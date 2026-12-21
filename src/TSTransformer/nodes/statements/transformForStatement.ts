import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { transformIdentifierDefined } from "TSTransformer/nodes/expressions/transformIdentifier";
import { transformExpressionStatementInner } from "TSTransformer/nodes/statements/transformExpressionStatement";
import {
	isVarDeclaration,
	transformVariableDeclaration,
} from "TSTransformer/nodes/statements/transformVariableStatement";
import { transformStatementList } from "TSTransformer/nodes/transformStatementList";
import { createTruthinessChecks } from "TSTransformer/util/createTruthinessChecks";
import { getConstantInteger } from "TSTransformer/util/getConstantInteger";
import { getDeclaredVariables } from "TSTransformer/util/getDeclaredVariables";
import { getLiteralNumberValue } from "TSTransformer/util/getLiteralNumberValue";
import { getStatements } from "TSTransformer/util/getStatements";
import { offset } from "TSTransformer/util/offset";
import { getAncestor, isAncestorOf, skipDownwards } from "TSTransformer/util/traversal";
import ts from "typescript";

function isIdWriteOrAsyncRead(state: TransformState, forStatement: ts.ForStatement, id: ts.Identifier) {
	return ts.FindAllReferences.Core.eachSymbolReferenceInFile(
		id,
		state.typeChecker,
		id.getSourceFile(),
		token => {
			// write
			if (
				ts.isWriteAccess(token) &&
				(!forStatement.incrementor || !isAncestorOf(forStatement.incrementor, token))
			) {
				return true;
			}

			// async read
			const ancestor = getAncestor(token, v => v === forStatement || ts.isFunctionLike(v));
			if (ancestor && ancestor !== forStatement) {
				return true;
			}
		},
		forStatement,
	);
}

// closures need a fresh local for each iteration, so a temporary outside the `while` loop carries the value
// from one iteration to the next
function transformLoopVariables(
	state: TransformState,
	node: ts.ForStatement,
	initializer: ts.VariableDeclarationList,
	whileStatements: luau.List<luau.Statement>,
) {
	if (isVarDeclaration(initializer)) {
		DiagnosticService.addDiagnostic(errors.noVar(node));
	}

	const loopVariables = getDeclaredVariables(initializer)
		.filter(id => isIdWriteOrAsyncRead(state, node, id))
		.map(id => {
			const symbol = state.typeChecker.getSymbolAtLocation(id);
			assert(symbol);

			const name = id.getText();
			const carriedId = luau.tempId(name);

			// the initializer's own references must keep the initial binding instead of observing later iterations
			const isReferencedInInitializer = ts.FindAllReferences.Core.isSymbolReferencedInFile(
				id,
				state.typeChecker,
				id.getSourceFile(),
				initializer,
			);
			const initialId = isReferencedInInitializer ? luau.tempId(`${name}Copy`) : carriedId;
			state.symbolToIdMap.set(symbol, initialId);

			return { id, symbol, initialId, carriedId };
		});

	const statements = luau.list.make<luau.Statement>();
	for (const declaration of initializer.declarations) {
		luau.list.pushList(statements, transformVariableDeclaration(state, declaration));
	}

	const finalizers = luau.list.make<luau.Statement>();
	for (const { id, symbol, initialId, carriedId } of loopVariables) {
		if (initialId !== carriedId) {
			// local _i = _iCopy
			luau.list.push(
				statements,
				luau.create(luau.SyntaxKind.VariableDeclaration, { left: carriedId, right: initialId }),
			);
		}

		state.symbolToIdMap.delete(symbol);
		const realId = transformIdentifierDefined(state, id);

		// local i = _i
		luau.list.push(
			whileStatements,
			luau.create(luau.SyntaxKind.VariableDeclaration, { left: realId, right: carriedId }),
		);

		// _i = i
		luau.list.push(
			finalizers,
			luau.create(luau.SyntaxKind.Assignment, { left: carriedId, operator: "=", right: realId }),
		);
	}
	state.loopFinalizers.set(node, finalizers);

	return statements;
}

function transformForStatementFallback(state: TransformState, node: ts.ForStatement): luau.List<luau.Statement> {
	const { initializer, condition, incrementor, statement } = node;

	const result = luau.list.make<luau.Statement>();
	const whileStatements = luau.list.make<luau.Statement>();

	if (initializer) {
		luau.list.pushList(
			result,
			ts.isVariableDeclarationList(initializer)
				? transformLoopVariables(state, node, initializer, whileStatements)
				: transformExpressionStatementInner(state, initializer),
		);
	}

	if (incrementor) {
		const shouldIncrement = luau.tempId("shouldIncrement");

		// local _shouldIncrement = false
		luau.list.push(
			result,
			luau.create(luau.SyntaxKind.VariableDeclaration, {
				left: shouldIncrement,
				right: luau.bool(false),
			}),
		);

		const incrementorStatements = transformExpressionStatementInner(state, incrementor);

		// if _shouldIncrement then
		// 	[incrementorStatements]
		// else
		// 	_shouldIncrement = true
		// end
		luau.list.push(
			whileStatements,
			luau.create(luau.SyntaxKind.IfStatement, {
				condition: shouldIncrement,
				statements: incrementorStatements,
				elseBody: luau.list.make(
					luau.create(luau.SyntaxKind.Assignment, {
						left: shouldIncrement,
						operator: "=",
						right: luau.bool(true),
					}),
				),
			}),
		);
	}

	const conditionPrereqs = new Prereqs();
	let conditionExp = condition
		? createTruthinessChecks(
				state,
				conditionPrereqs,
				transformExpression(state, conditionPrereqs, condition),
				condition,
			)
		: luau.bool(true);

	luau.list.pushList(whileStatements, conditionPrereqs.statements);

	if (!luau.list.isEmpty(whileStatements)) {
		if (condition) {
			// if not [conditionExp] then
			//	break
			// end
			luau.list.push(
				whileStatements,
				luau.create(luau.SyntaxKind.IfStatement, {
					condition: luau.unary("not", conditionExp),
					statements: luau.list.make(luau.create(luau.SyntaxKind.BreakStatement, {})),
					elseBody: luau.list.make(),
				}),
			);
		}
		conditionExp = luau.bool(true);
	}

	luau.list.pushList(whileStatements, transformStatementList(state, statement, getStatements(statement)));

	const finalizers = state.loopFinalizers.get(node);
	if (finalizers && (!whileStatements.tail || !luau.isFinalStatement(whileStatements.tail.value))) {
		luau.list.pushList(whileStatements, finalizers);
	}

	luau.list.push(
		result,
		luau.create(luau.SyntaxKind.WhileStatement, {
			condition: conditionExp,
			statements: whileStatements,
		}),
	);

	return result.head === result.tail
		? result
		: luau.list.make(luau.create(luau.SyntaxKind.DoStatement, { statements: result }));
}

function isLoopVariable(state: TransformState, expression: ts.Expression, symbol: ts.Symbol) {
	const node = skipDownwards(expression);
	return ts.isIdentifier(node) && state.typeChecker.getSymbolAtLocation(node) === symbol;
}

interface OptimizedStep {
	value: number;
	expression?: ts.Expression;
	negate: boolean;
}

function getOptimizedIncrementorStep(
	state: TransformState,
	incrementor: ts.Expression,
	idSymbol: ts.Symbol,
): OptimizedStep | undefined {
	incrementor = skipDownwards(incrementor);
	if (ts.isBinaryExpression(incrementor) && isLoopVariable(state, incrementor.left, idSymbol)) {
		let update = incrementor;
		if (incrementor.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
			const right = skipDownwards(incrementor.right);
			if (!ts.isBinaryExpression(right)) {
				return undefined;
			}
			update = right;
		} else if (
			incrementor.operatorToken.kind !== ts.SyntaxKind.PlusEqualsToken &&
			incrementor.operatorToken.kind !== ts.SyntaxKind.MinusEqualsToken
		) {
			return undefined;
		}

		const operator = update.operatorToken.kind;
		let negate: boolean;
		if (operator === ts.SyntaxKind.PlusToken || operator === ts.SyntaxKind.PlusEqualsToken) {
			negate = false;
		} else if (operator === ts.SyntaxKind.MinusToken || operator === ts.SyntaxKind.MinusEqualsToken) {
			negate = true;
		} else {
			return undefined;
		}

		let expression: ts.Expression;
		if (isLoopVariable(state, update.left, idSymbol)) {
			expression = update.right;
		} else if (operator === ts.SyntaxKind.PlusToken && isLoopVariable(state, update.right, idSymbol)) {
			expression = update.left;
		} else {
			return undefined;
		}

		const value = getConstantInteger(state, expression, true);
		if (value !== undefined) {
			return { value: negate ? -value : value, expression, negate };
		}
	} else if (
		(ts.isPostfixUnaryExpression(incrementor) || ts.isPrefixUnaryExpression(incrementor)) &&
		isLoopVariable(state, incrementor.operand, idSymbol)
	) {
		if (incrementor.operator === ts.SyntaxKind.PlusPlusToken) {
			return { value: 1, negate: false };
		} else if (incrementor.operator === ts.SyntaxKind.MinusMinusToken) {
			return { value: -1, negate: false };
		}
	}
}

function getOptimizedCondition(state: TransformState, condition: ts.Expression, idSymbol: ts.Symbol) {
	condition = skipDownwards(condition);
	if (!ts.isBinaryExpression(condition)) {
		return undefined;
	}

	const operator = condition.operatorToken.kind;
	const isLess = operator === ts.SyntaxKind.LessThanToken || operator === ts.SyntaxKind.LessThanEqualsToken;
	const isGreater = operator === ts.SyntaxKind.GreaterThanToken || operator === ts.SyntaxKind.GreaterThanEqualsToken;
	if (!isLess && !isGreater) {
		return undefined;
	}

	const inclusive =
		operator === ts.SyntaxKind.LessThanEqualsToken || operator === ts.SyntaxKind.GreaterThanEqualsToken;

	if (isLoopVariable(state, condition.left, idSymbol)) {
		return { bound: condition.right, ascending: isLess, inclusive };
	} else if (isLoopVariable(state, condition.right, idSymbol)) {
		return { bound: condition.left, ascending: isGreater, inclusive };
	}
}

function isMutatedInBody(state: TransformState, identifier: ts.Identifier, body: ts.Statement): boolean {
	return (
		ts.FindAllReferences.Core.eachSymbolReferenceInFile(
			identifier,
			state.typeChecker,
			identifier.getSourceFile(),
			ts.isWriteAccess,
			body,
		) === true
	);
}

function transformForStatementOptimized(state: TransformState, node: ts.ForStatement) {
	const { initializer, condition, incrementor, statement } = node;

	if (
		!initializer ||
		!ts.isVariableDeclarationList(initializer) ||
		!(initializer.flags & ts.NodeFlags.Let) ||
		initializer.declarations.length !== 1
	) {
		return undefined;
	}

	const { name: decName, initializer: decInit } = initializer.declarations[0];
	if (!ts.isIdentifier(decName) || decInit === undefined) {
		return undefined;
	}

	const idSymbol = state.typeChecker.getSymbolAtLocation(decName);
	assert(idSymbol);

	const startValue = getConstantInteger(state, decInit);
	if (startValue === undefined) {
		return undefined;
	}

	// require a nonzero constant step that updates the declared loop variable

	if (!incrementor) {
		return undefined;
	}

	const increment = getOptimizedIncrementorStep(state, incrementor, idSymbol);
	if (!increment || increment.value === 0) {
		return undefined;
	}

	const comparison = condition && getOptimizedCondition(state, condition, idSymbol);
	if (!comparison) {
		return undefined;
	}

	const { bound, ascending, inclusive } = comparison;
	if (ascending !== increment.value > 0) {
		return undefined;
	}

	if (getConstantInteger(state, bound) === undefined) {
		return undefined;
	}

	if (isMutatedInBody(state, decName, statement)) {
		return undefined;
	}

	// commit to the optimization and start transforming..

	const id = transformIdentifierDefined(state, decName);

	const startPrereqs = new Prereqs();
	const start = transformExpression(state, startPrereqs, decInit);
	assert(luau.list.isEmpty(startPrereqs.statements));
	const endPrereqs = new Prereqs();
	let end = transformExpression(state, endPrereqs, bound);
	assert(luau.list.isEmpty(endPrereqs.statements));

	let step: luau.Expression = luau.number(increment.value);
	if (increment.expression) {
		const stepPrereqs = new Prereqs();
		const expression = transformExpression(state, stepPrereqs, increment.expression);
		assert(luau.list.isEmpty(stepPrereqs.statements));

		// retain references and arithmetic, but keep the existing compact spelling of literal steps
		if (getLiteralNumberValue(expression) === undefined) {
			step = increment.negate ? luau.unary("-", expression) : expression;
		}
	}

	const statements = transformStatementList(state, statement, getStatements(statement));

	if (!inclusive) {
		end = offset(end, ascending ? -1 : 1);
	}

	return luau.list.make(luau.create(luau.SyntaxKind.NumericForStatement, { id, start, end, step, statements }));
}

export function transformForStatement(state: TransformState, node: ts.ForStatement): luau.List<luau.Statement> {
	if (state.data.projectOptions.optimizedLoops) {
		const optimized = transformForStatementOptimized(state, node);
		if (optimized) {
			return optimized;
		}
	}
	return transformForStatementFallback(state, node);
}

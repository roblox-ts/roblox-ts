import luau from "@roblox-ts/luau-ast";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { transformIdentifierDefined } from "TSTransformer/nodes/expressions/transformIdentifier";
import { transformStatementList } from "TSTransformer/nodes/transformStatementList";
import { createHoistDeclaration } from "TSTransformer/util/createHoistDeclaration";
import { expressionMightMutate } from "TSTransformer/util/expressionMightMutate";
import { getAncestor, skipDownwards } from "TSTransformer/util/traversal";
import { validateIdentifier } from "TSTransformer/util/validateIdentifier";
import ts from "typescript";

// function declarations in a case block are initialized when the block is entered, before any
// case is selected, so they cannot be emitted inside the clause that declares them
function getClauseFunctionDeclarations(node: ts.SwitchStatement) {
	return node.caseBlock.clauses.flatMap(clause =>
		clause.statements.filter(
			(statement): statement is ts.FunctionDeclaration =>
				ts.isFunctionDeclaration(statement) && statement.body !== undefined && statement.name !== undefined,
		),
	);
}

// bindings declared in a clause and captured by one of those functions must be declared before
// the function definition, or the closure would read a global instead of the clause binding
function collectSwitchHoists(
	state: TransformState,
	node: ts.SwitchStatement,
	functionDeclarations: Array<ts.FunctionDeclaration>,
) {
	const hoists = new Map<ts.Symbol, ts.Identifier>();
	const addHoist = (identifier: ts.Identifier) => {
		const symbol = state.typeChecker.getSymbolAtLocation(identifier);
		if (symbol && !hoists.has(symbol)) {
			hoists.set(symbol, identifier);
			state.isHoisted.set(symbol, true);
		}
	};

	for (const declaration of functionDeclarations) {
		assert(declaration.name);
		addHoist(declaration.name);
	}

	const clauses = new Set<ts.Node>(node.caseBlock.clauses);
	const visit = (child: ts.Node) => {
		if (ts.isIdentifier(child)) {
			const symbol = state.typeChecker.getSymbolAtLocation(child);
			const declaration = symbol?.valueDeclaration;
			if (declaration && !ts.isParameter(declaration)) {
				const statement = getAncestor(declaration, ts.isStatement);
				if (
					statement &&
					clauses.has(statement.parent) &&
					!(ts.isFunctionDeclaration(statement) && statement.body === undefined)
				) {
					addHoist(child);
				}
			}
		}
		ts.forEachChild(child, visit);
	};
	for (const declaration of functionDeclarations) {
		assert(declaration.body);
		visit(declaration.body);
	}

	return hoists;
}

function extractFunctionDeclarations(
	state: TransformState,
	statements: luau.List<luau.Statement>,
	definitions: Array<luau.Statement>,
) {
	const remaining = luau.list.make<luau.Statement>();
	for (const statement of luau.list.toArray(statements)) {
		if (state.clauseFunctionDefinitions.delete(statement)) {
			definitions.push(luau.isFunctionDeclaration(statement) ? { ...statement, localize: false } : statement);
		} else {
			luau.list.push(remaining, statement);
		}
	}
	return remaining;
}

function canCompareIdentifierDirectly(state: TransformState, node: ts.SwitchStatement, expression: luau.Expression) {
	const identifier = skipDownwards(node.expression);
	if (!ts.isIdentifier(identifier) || !luau.isIdentifier(expression)) {
		return false;
	}

	// declarations shared by case bodies can be hoisted ahead of their comparisons
	if (
		state.typeChecker.resolveName(identifier.text, node.caseBlock, ts.SymbolFlags.Value, false) !==
		state.typeChecker.getSymbolAtLocation(identifier)
	) {
		return false;
	}

	// literal labels cannot mutate the operand, and fallthrough skips later comparisons
	return node.caseBlock.clauses.every(clause => {
		if (ts.isDefaultClause(clause)) {
			return true;
		}

		const label = skipDownwards(clause.expression);
		return (
			ts.isStringLiteralLike(label) ||
			ts.isNumericLiteral(label) ||
			label.kind === ts.SyntaxKind.TrueKeyword ||
			label.kind === ts.SyntaxKind.FalseKeyword
		);
	});
}

function transformCaseClauseExpression(
	state: TransformState,
	caseClauseExpression: ts.Expression,
	switchExpression: luau.Expression,
	fallThroughFlagId: luau.TemporaryIdentifier,
	canFallThroughTo: boolean,
) {
	const caseValueId = luau.tempId("caseValue");
	const casePrereqs = new Prereqs();
	const expression = transformExpression(state, casePrereqs, caseClauseExpression);
	let prereqStatements = luau.list.make<luau.Statement>();
	luau.list.pushList(prereqStatements, casePrereqs.statements);
	const caseValueMightMutate = expressionMightMutate(state, expression, caseClauseExpression);

	if (caseValueMightMutate) {
		luau.list.push(
			prereqStatements,
			luau.create(luau.SyntaxKind.VariableDeclaration, {
				left: caseValueId,
				right: expression,
			}),
		);
	}

	let condition: luau.Expression = luau.binary(
		switchExpression,
		"==",
		caseValueMightMutate ? caseValueId : expression,
	);

	if (canFallThroughTo) {
		if (!luau.list.isEmpty(prereqStatements)) {
			const noFallThroughCondition = luau.unary("not", fallThroughFlagId);

			luau.list.push(
				prereqStatements,
				luau.create(luau.SyntaxKind.Assignment, {
					left: fallThroughFlagId,
					operator: "=",
					right: condition,
				}),
			);

			prereqStatements = luau.list.make<luau.Statement>(
				luau.create(luau.SyntaxKind.IfStatement, {
					condition: noFallThroughCondition,
					statements: prereqStatements,
					elseBody: luau.list.make<luau.Statement>(),
				}),
			);

			condition = fallThroughFlagId;
		} else {
			condition = luau.binary(fallThroughFlagId, "or", condition);
		}
	}

	return {
		condition,
		prereqStatements,
	};
}

function transformCaseClause(
	state: TransformState,
	node: ts.CaseClause,
	switchExpression: luau.Expression,
	fallThroughFlagId: luau.TemporaryIdentifier,
	canFallThroughTo: boolean,
	shouldUpdateFallThroughFlag: boolean,
	functionDefinitions: Array<luau.Statement>,
) {
	const { condition, prereqStatements } = transformCaseClauseExpression(
		state,
		node.expression,
		switchExpression,
		fallThroughFlagId,
		canFallThroughTo,
	);

	const nonEmptyStatements = node.statements.filter(v => !ts.isEmptyStatement(v));
	const firstStatement = nonEmptyStatements[0];
	const transformedStatements =
		nonEmptyStatements.length === 1 && ts.isBlock(firstStatement)
			? transformStatementList(state, firstStatement, firstStatement.statements)
			: transformStatementList(state, node, node.statements);
	const statements = extractFunctionDeclarations(state, transformedStatements, functionDefinitions);

	const canFallThroughFrom = statements.tail === undefined || !luau.isFinalStatement(statements.tail.value);
	if (canFallThroughFrom && shouldUpdateFallThroughFlag) {
		luau.list.push(
			statements,
			luau.create(luau.SyntaxKind.Assignment, {
				left: fallThroughFlagId,
				operator: "=",
				right: luau.bool(true),
			}),
		);
	}

	const clauseStatements = luau.list.make<luau.Statement>();

	const hoistDeclaration = createHoistDeclaration(state, node);
	if (hoistDeclaration) {
		luau.list.push(clauseStatements, hoistDeclaration);
	}

	luau.list.push(
		clauseStatements,
		luau.create(luau.SyntaxKind.IfStatement, {
			condition,
			statements,
			elseBody: luau.list.make(),
		}),
	);

	return {
		canFallThroughFrom,
		prereqs: prereqStatements,
		clauseStatements,
	};
}

export function transformSwitchStatement(state: TransformState, node: ts.SwitchStatement) {
	const result = luau.list.make<luau.Statement>();
	const prereqs = new Prereqs();
	const switchExpression = transformExpression(state, prereqs, node.expression);
	const needsCapture =
		expressionMightMutate(state, switchExpression, node.expression) &&
		!canCompareIdentifierDirectly(state, node, switchExpression);
	const expression = needsCapture
		? prereqs.pushToVar(switchExpression, "exp")
		: prereqs.pushToVarIfComplex(switchExpression, "exp");
	luau.list.pushList(result, prereqs.statements);
	const fallThroughFlagId = luau.tempId("fallthrough");

	let isFallThroughFlagNeeded = false;

	const functionDeclarations = getClauseFunctionDeclarations(node);
	const switchHoists = collectSwitchHoists(state, node, functionDeclarations);
	const functionDefinitions = new Array<luau.Statement>();

	const statements = luau.list.make<luau.Statement>();
	let canFallThroughTo = false;
	for (let i = 0; i < node.caseBlock.clauses.length; i++) {
		const caseClauseNode = node.caseBlock.clauses[i];

		if (ts.isCaseClause(caseClauseNode)) {
			const shouldUpdateFallThroughFlag =
				i < node.caseBlock.clauses.length - 1 && ts.isCaseClause(node.caseBlock.clauses[i + 1]);
			const {
				canFallThroughFrom,
				prereqs: prereqStatements,
				clauseStatements,
			} = transformCaseClause(
				state,
				caseClauseNode,
				expression,
				fallThroughFlagId,
				canFallThroughTo,
				shouldUpdateFallThroughFlag,
				functionDefinitions,
			);

			luau.list.pushList(statements, prereqStatements);
			luau.list.pushList(statements, clauseStatements);

			canFallThroughTo = canFallThroughFrom;

			// the flag is only written when a following case clause can read it; falling into `default` needs none
			if (canFallThroughFrom && shouldUpdateFallThroughFlag) {
				isFallThroughFlagNeeded = true;
			}
		} else {
			luau.list.pushList(
				statements,
				extractFunctionDeclarations(
					state,
					transformStatementList(state, caseClauseNode, caseClauseNode.statements),
					functionDefinitions,
				),
			);
			break;
		}
	}

	if (functionDefinitions.length > 0) {
		luau.list.unshiftList(statements, luau.list.make(...functionDefinitions));
		const hoistIds = [...switchHoists.values()];
		hoistIds.forEach(validateIdentifier);
		luau.list.unshift(
			statements,
			luau.create(luau.SyntaxKind.VariableDeclaration, {
				left: luau.list.make(...hoistIds.map(id => transformIdentifierDefined(state, id))),
				right: undefined,
			}),
		);
	}

	if (isFallThroughFlagNeeded) {
		luau.list.unshift(
			statements,
			luau.create(luau.SyntaxKind.VariableDeclaration, {
				left: fallThroughFlagId,
				right: luau.bool(false),
			}),
		);
	}

	luau.list.push(
		result,
		luau.create(luau.SyntaxKind.RepeatStatement, {
			condition: luau.bool(true),
			statements,
		}),
	);
	return result;
}

import luau from "@roblox-ts/luau-ast";
import { TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { transformStatementList } from "TSTransformer/nodes/transformStatementList";
import { createHoistDeclaration } from "TSTransformer/util/createHoistDeclaration";
import { expressionMightMutate } from "TSTransformer/util/expressionMightMutate";
import { getLastNonCommentStatement } from "TSTransformer/util/getLastNonCommentStatement";
import { skipDownwards } from "TSTransformer/util/traversal";
import ts from "typescript";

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

function transformClauseStatements(
	state: TransformState,
	node: ts.CaseOrDefaultClause,
	fallThroughFlagId: luau.TemporaryIdentifier,
	shouldUpdateFallThroughFlag: boolean,
) {
	const nonEmptyStatements = node.statements.filter(v => !ts.isEmptyStatement(v));
	const firstStatement = nonEmptyStatements[0];
	const statements =
		nonEmptyStatements.length === 1 && ts.isBlock(firstStatement)
			? transformStatementList(state, firstStatement, firstStatement.statements)
			: transformStatementList(state, node, node.statements);

	const lastStatement = getLastNonCommentStatement(statements.tail);
	const canFallThroughFrom = lastStatement === undefined || !luau.isFinalStatement(lastStatement.value);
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

	return { statements, canFallThroughFrom };
}

function transformCaseClause(
	state: TransformState,
	node: ts.CaseClause,
	switchExpression: luau.Expression,
	fallThroughFlagId: luau.TemporaryIdentifier,
	canFallThroughTo: boolean,
	shouldUpdateFallThroughFlag: boolean,
) {
	const { condition, prereqStatements } = transformCaseClauseExpression(
		state,
		node.expression,
		switchExpression,
		fallThroughFlagId,
		canFallThroughTo,
	);

	const { statements, canFallThroughFrom } = transformClauseStatements(
		state,
		node,
		fallThroughFlagId,
		shouldUpdateFallThroughFlag,
	);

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

function createClauseHoistDeclarations(state: TransformState, clauses: ReadonlyArray<ts.CaseOrDefaultClause>) {
	const hoistDeclarations = luau.list.make<luau.Statement>();
	for (const clause of clauses) {
		const hoistDeclaration = createHoistDeclaration(state, clause);
		if (hoistDeclaration) {
			luau.list.push(hoistDeclarations, hoistDeclaration);
		}
	}
	return hoistDeclarations;
}

function transformCaseSelection(
	state: TransformState,
	caseClauses: ReadonlyArray<ts.CaseClause>,
	switchExpression: luau.Expression,
	fallThroughFlagId: luau.TemporaryIdentifier,
	caseIndexId: luau.TemporaryIdentifier,
) {
	const caseExpressions = caseClauses.map(caseClause =>
		transformCaseClauseExpression(state, caseClause.expression, switchExpression, fallThroughFlagId, false),
	);

	// a flat sequence keeps one label temporary in scope at a time and bounds the nesting depth
	const selection = luau.list.make<luau.Statement>();
	for (let i = 0; i < caseExpressions.length; i++) {
		const { condition, prereqStatements } = caseExpressions[i];
		const noMatchCondition = luau.unary("not", caseIndexId);
		const createMatch = (matchCondition: luau.Expression) =>
			luau.create(luau.SyntaxKind.IfStatement, {
				condition: matchCondition,
				statements: luau.list.make<luau.Statement>(
					luau.create(luau.SyntaxKind.Assignment, {
						left: caseIndexId,
						operator: "=",
						right: luau.number(i + 1),
					}),
				),
				elseBody: luau.list.make(),
			});

		if (i === 0) {
			luau.list.pushList(selection, prereqStatements);
			luau.list.push(selection, createMatch(condition));
		} else if (luau.list.isEmpty(prereqStatements)) {
			luau.list.push(selection, createMatch(luau.binary(noMatchCondition, "and", condition)));
		} else {
			luau.list.push(prereqStatements, createMatch(condition));
			luau.list.push(
				selection,
				luau.create(luau.SyntaxKind.IfStatement, {
					condition: noMatchCondition,
					statements: prereqStatements,
					elseBody: luau.list.make(),
				}),
			);
		}
	}

	return selection;
}

function transformDefaultClauseWithLaterCases(
	state: TransformState,
	defaultClause: ts.DefaultClause,
	caseClauses: ReadonlyArray<ts.CaseClause>,
	switchExpression: luau.Expression,
	fallThroughFlagId: luau.TemporaryIdentifier,
	canFallThroughTo: boolean,
) {
	const caseIndexId = luau.tempId("case");

	// every case label is tested before `default` is selected, but not when an earlier case falls into `default`
	let selection = transformCaseSelection(state, caseClauses, switchExpression, fallThroughFlagId, caseIndexId);
	if (canFallThroughTo) {
		selection = luau.list.make<luau.Statement>(
			luau.create(luau.SyntaxKind.IfStatement, {
				condition: luau.unary("not", fallThroughFlagId),
				statements: selection,
				elseBody: luau.list.make(),
			}),
		);
	}

	const clauseStatements = luau.list.make<luau.Statement>();
	const defaultBody = transformClauseStatements(state, defaultClause, fallThroughFlagId, true);
	luau.list.push(
		clauseStatements,
		luau.create(luau.SyntaxKind.IfStatement, {
			condition: luau.unary("not", caseIndexId),
			statements: defaultBody.statements,
			elseBody: luau.list.make(),
		}),
	);

	let isFallThroughFlagNeeded = defaultBody.canFallThroughFrom;
	let canFallThroughToCase = defaultBody.canFallThroughFrom;
	for (let i = 0; i < caseClauses.length; i++) {
		const shouldUpdateFallThroughFlag = i < caseClauses.length - 1;
		const caseBody = transformClauseStatements(
			state,
			caseClauses[i],
			fallThroughFlagId,
			shouldUpdateFallThroughFlag,
		);

		let condition: luau.Expression = luau.binary(caseIndexId, "==", luau.number(i + 1));
		if (canFallThroughToCase) {
			condition = luau.binary(fallThroughFlagId, "or", condition);
		}

		luau.list.push(
			clauseStatements,
			luau.create(luau.SyntaxKind.IfStatement, {
				condition,
				statements: caseBody.statements,
				elseBody: luau.list.make(),
			}),
		);

		canFallThroughToCase = caseBody.canFallThroughFrom;
		if (caseBody.canFallThroughFrom && shouldUpdateFallThroughFlag) {
			isFallThroughFlagNeeded = true;
		}
	}

	const statements = luau.list.make<luau.Statement>(
		luau.create(luau.SyntaxKind.VariableDeclaration, { left: caseIndexId, right: undefined }),
	);
	luau.list.pushList(statements, selection);
	// declarations above the comparisons would shadow an operand that is not captured
	luau.list.pushList(statements, createClauseHoistDeclarations(state, [defaultClause, ...caseClauses]));
	luau.list.pushList(statements, clauseStatements);

	return { statements, isFallThroughFlagNeeded };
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

	const clauses = node.caseBlock.clauses;
	const defaultIndex = clauses.findIndex(ts.isDefaultClause);
	const casesAfterDefault = defaultIndex === -1 ? [] : clauses.slice(defaultIndex + 1).filter(ts.isCaseClause);

	let isFallThroughFlagNeeded = false;

	const statements = luau.list.make<luau.Statement>();
	let canFallThroughTo = false;
	for (let i = 0; i < clauses.length; i++) {
		const caseClauseNode = clauses[i];

		if (ts.isCaseClause(caseClauseNode)) {
			const nextClause = clauses[i + 1];
			const shouldUpdateFallThroughFlag =
				nextClause !== undefined && (ts.isCaseClause(nextClause) || casesAfterDefault.length > 0);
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
			);

			luau.list.pushList(statements, prereqStatements);
			luau.list.pushList(statements, clauseStatements);

			canFallThroughTo = canFallThroughFrom;

			// the flag is only written when a later clause can read it; falling into a final `default` needs none
			if (canFallThroughFrom && shouldUpdateFallThroughFlag) {
				isFallThroughFlagNeeded = true;
			}
		} else if (casesAfterDefault.length === 0) {
			const defaultStatements = transformStatementList(state, caseClauseNode, caseClauseNode.statements);
			luau.list.pushList(statements, createClauseHoistDeclarations(state, [caseClauseNode]));
			luau.list.pushList(statements, defaultStatements);
			break;
		} else {
			const defaultResult = transformDefaultClauseWithLaterCases(
				state,
				caseClauseNode,
				casesAfterDefault,
				expression,
				fallThroughFlagId,
				canFallThroughTo,
			);
			luau.list.pushList(statements, defaultResult.statements);
			if (defaultResult.isFallThroughFlagNeeded) {
				isFallThroughFlagNeeded = true;
			}
			break;
		}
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

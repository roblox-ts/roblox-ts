import luau from "@roblox-ts/luau-ast";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { createTruthinessChecks, willCreateTruthinessChecks } from "TSTransformer/util/createTruthinessChecks";
import { getKindName } from "TSTransformer/util/getKindName";
import { isBooleanLiteralType, isPossiblyType } from "TSTransformer/util/types";
import ts from "typescript";

interface LogicalChainItem {
	node: ts.Expression;
	expression: luau.Expression;
	statements: luau.List<luau.Statement>;
	inline: boolean;
}

// split a left-associated chain such as a && b && c into operands in source order
function flattenByOperator(node: ts.Expression, operatorKind: ts.SyntaxKind) {
	const result = new Array<ts.Expression>();
	while (ts.isBinaryExpression(node) && node.operatorToken.kind === operatorKind) {
		result.push(node.right);
		node = node.left;
	}
	result.push(node);
	return result.reverse();
}

function getLogicalChain(state: TransformState, node: ts.BinaryExpression, operator: "and" | "or" | undefined) {
	const operands = flattenByOperator(node, node.operatorToken.kind);
	const chain = new Array<LogicalChainItem>();

	for (const [index, operand] of operands.entries()) {
		const prereqs = new Prereqs();
		const expression = transformExpression(state, prereqs, operand);

		// the final operand only supplies a value, so it needs no truthiness check
		const inline =
			operator !== undefined &&
			luau.list.isEmpty(prereqs.statements) &&
			(index === operands.length - 1 || !willCreateTruthinessChecks(state.getType(operand)));
		const previous = chain[chain.length - 1];
		if (inline && previous?.inline) {
			previous.expression = luau.binary(previous.expression, operator, expression);
		} else {
			chain.push({ node: operand, expression, statements: prereqs.statements, inline });
		}
	}

	return chain;
}

export function transformLogical(state: TransformState, prereqs: Prereqs, node: ts.BinaryExpression): luau.Expression {
	const kind = node.operatorToken.kind;
	const isAnd = kind === ts.SyntaxKind.AmpersandAmpersandToken;
	const isOr = kind === ts.SyntaxKind.BarBarToken;
	const isNullish = kind === ts.SyntaxKind.QuestionQuestionToken;
	if (!isAnd && !isOr && !isNullish) {
		assert(false, `Operator not implemented: ${getKindName(kind)}`);
	}

	// Luau's or would discard a valid false value on the left of ??
	const canInline = !isNullish || !isPossiblyType(state.getType(node), isBooleanLiteralType(state, false));
	const operator = isAnd ? "and" : "or";
	const chain = getLogicalChain(state, node, canInline ? operator : undefined);
	if (chain.length === 1) {
		return chain[0].expression;
	}

	const first = chain[0];
	prereqs.pushList(first.statements);
	const result = prereqs.pushToVar(first.expression, "condition");

	function appendBranch(scope: Prereqs, index: number) {
		if (index === chain.length) {
			return;
		}

		let condition: luau.Expression;
		if (isNullish) {
			condition = luau.binary(result, "==", luau.nil());
		} else {
			condition = createTruthinessChecks(state, scope, result, chain[index - 1].node);
			if (isOr) {
				condition = luau.unary("not", condition);
			}
		}

		const item = chain[index];
		const branch = new Prereqs();
		branch.pushList(item.statements);
		branch.push(luau.create(luau.SyntaxKind.Assignment, { left: result, operator: "=", right: item.expression }));
		appendBranch(branch, index + 1);
		scope.push(
			luau.create(luau.SyntaxKind.IfStatement, {
				condition,
				statements: branch.statements,
				elseBody: luau.list.make(),
			}),
		);
	}

	appendBranch(prereqs, 1);
	return result;
}

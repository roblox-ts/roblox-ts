import luau from "@roblox-ts/luau-ast";
import { SYMBOL_NAMES, TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { ensureTransformOrder } from "TSTransformer/util/ensureTransformOrder";
import { isReturnBlockedByTryStatement } from "TSTransformer/util/isBlockedByTryStatement";
import { callReturnsLuaTuple, functionReturnsLuaTuple, unpackTuple } from "TSTransformer/util/returnsLuaTuple";
import { skipDownwards } from "TSTransformer/util/traversal";
import { getFirstDefinedSymbol } from "TSTransformer/util/types";
import ts from "typescript";

function isTupleMacro(state: TransformState, expression: ts.CallExpression) {
	const symbol = getFirstDefinedSymbol(state, state.getType(expression.expression));
	if (symbol && symbol === state.services.macroManager.getSymbolOrThrow(SYMBOL_NAMES.$tuple)) {
		return true;
	}
	return false;
}

export function transformReturnStatementInner(
	state: TransformState,
	returnExp: ts.Expression,
): luau.List<luau.Statement> {
	const result = luau.list.make<luau.Statement>();
	const prereqs = new Prereqs();

	let expression: luau.Expression | luau.List<luau.Expression>;

	const multiple = functionReturnsLuaTuple(state, returnExp);
	const innerReturnExp = skipDownwards(returnExp);
	if (ts.isCallExpression(innerReturnExp) && isTupleMacro(state, innerReturnExp)) {
		const args = ensureTransformOrder(state, prereqs, innerReturnExp.arguments);
		expression = multiple ? luau.list.make(...args) : luau.array(args);
	} else {
		expression = transformExpression(state, prereqs, innerReturnExp);
		const returnsMultiple =
			luau.isCall(expression) &&
			ts.isCallExpression(innerReturnExp) &&
			callReturnsLuaTuple(state, innerReturnExp);
		if (returnsMultiple && !multiple) {
			expression = luau.array([expression]);
		} else if (multiple && !returnsMultiple) {
			if (luau.isArray(expression)) {
				expression = expression.members;
			} else {
				expression = unpackTuple(state, state.getType(returnExp), expression);
			}
		}
	}

	luau.list.pushList(result, prereqs.statements);

	if (isReturnBlockedByTryStatement(returnExp)) {
		state.markTryUses("usesReturn");
		luau.list.push(
			result,
			luau.create(luau.SyntaxKind.ReturnStatement, {
				expression: luau.list.make<luau.Expression>(
					state.TS(returnExp, "TRY_RETURN"),
					luau.create(luau.SyntaxKind.Array, {
						members: luau.list.isList(expression) ? expression : luau.list.make(expression),
					}),
				),
			}),
		);
	} else {
		luau.list.push(result, luau.create(luau.SyntaxKind.ReturnStatement, { expression }));
	}

	return result;
}

export function transformReturnStatement(state: TransformState, node: ts.ReturnStatement) {
	if (!node.expression) {
		if (isReturnBlockedByTryStatement(node)) {
			state.markTryUses("usesReturn");
			return luau.list.make(
				luau.create(luau.SyntaxKind.ReturnStatement, {
					expression: luau.list.make<luau.Expression>(state.TS(node, "TRY_RETURN"), luau.array()),
				}),
			);
		}
		return luau.list.make(luau.create(luau.SyntaxKind.ReturnStatement, { expression: luau.nil() }));
	}
	return transformReturnStatementInner(state, node.expression);
}

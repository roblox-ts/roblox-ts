import luau from "@roblox-ts/luau-ast";
import { TransformState } from "TSTransformer";
import { isLuaTupleType } from "TSTransformer/util/types";
import { getFunctionReturnType } from "TSTransformer/util/validateLuaTuple";
import ts from "typescript";

export function wrapAsyncFunction(
	state: TransformState,
	node: ts.FunctionLikeDeclaration,
	callback: luau.FunctionExpression,
) {
	const multiple = isLuaTupleType(state)(getFunctionReturnType(state, node));
	return luau.call(state.TS(node, "async"), multiple ? [callback, luau.bool(true)] : [callback]);
}

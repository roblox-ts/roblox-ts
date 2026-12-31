import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { skipDownwards } from "TSTransformer/util/traversal";
import { isLuaTupleType } from "TSTransformer/util/types";
import ts from "typescript";

function isResultUnused(node: ts.Expression): boolean {
	const parent = node.parent;
	if (
		ts.isOuterExpression(parent) ||
		(ts.isConditionalExpression(parent) && parent.condition !== node) ||
		(ts.isBinaryExpression(parent) &&
			parent.right === node &&
			(ts.isCommaExpression(parent) || ts.isLogicalOrCoalescingBinaryExpression(parent)))
	) {
		return isResultUnused(parent);
	}
	return ts.expressionResultIsUnused(node);
}

export function transformAwaitExpression(state: TransformState, prereqs: Prereqs, node: ts.AwaitExpression) {
	// TS.await keeps only the first resolved value, but passes non-Promises through unchanged
	const tuple = isLuaTupleType(state);
	function resolvesTuple(type: ts.Type) {
		const result = state.typeChecker.getAwaitedType(type);
		return result && result !== type && (result.isUnion() ? result.types.some(tuple) : tuple(result));
	}

	const type = state.getType(node.expression);
	if (!isResultUnused(node) && (type.isUnion() ? type.types.some(resolvesTuple) : resolvesTuple(type))) {
		DiagnosticService.addDiagnostic(errors.noAwaitLuaTuple(node));
	}

	return luau.call(state.TS(node, "await"), [transformExpression(state, prereqs, skipDownwards(node.expression))]);
}

import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { skipDownwards } from "TSTransformer/util/traversal";
import { isLuaTupleType } from "TSTransformer/util/types";
import ts from "typescript";

export function transformAwaitExpression(state: TransformState, prereqs: Prereqs, node: ts.AwaitExpression) {
	const value = transformExpression(state, prereqs, skipDownwards(node.expression));

	// an outer assertion can change the stored type without changing how the promise resolves
	const type = state.typeChecker.getTypeAtLocation(node);
	const tuple = isLuaTupleType(state);
	if (tuple(type)) {
		if (tuple(state.getType(node.expression))) {
			return value;
		}
		return luau.array([luau.call(state.TS(node, "await"), [value, luau.bool(true)])]);
	}

	if (type.isUnion() && type.types.some(tuple)) {
		DiagnosticService.addDiagnostic(errors.noMixedLuaTupleReturn(node));
	}
	return luau.call(state.TS(node, "await"), [value]);
}

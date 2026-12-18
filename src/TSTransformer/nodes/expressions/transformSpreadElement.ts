import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { getAddIterableToArrayBuilder } from "TSTransformer/util/getAddIterableToArrayBuilder";
import { isArrayType, isDefinitelyType, isLuaTupleType } from "TSTransformer/util/types";
import { validateNotAnyType } from "TSTransformer/util/validateNotAny";
import { getTupleCall } from "TSTransformer/util/wrapReturnIfLuaTuple";
import ts from "typescript";

export function transformSpreadElement(state: TransformState, prereqs: Prereqs, node: ts.SpreadElement) {
	validateNotAnyType(state, node.expression);

	// array literal is caught and handled separately in transformArrayLiteralExpression.ts
	assert(!ts.isArrayLiteralExpression(node.parent) && node.parent.arguments);
	if (node.parent.arguments[node.parent.arguments.length - 1] !== node) {
		DiagnosticService.addDiagnostic(errors.noPrecedingSpreadElement(node));
	}

	const expression = transformExpression(state, prereqs, node.expression);

	const type = state.getType(node.expression);
	const call = isLuaTupleType(state)(type) && getTupleCall(expression);
	if (call) {
		return call;
	}
	if (isDefinitelyType(type, isArrayType(state))) {
		return luau.call(luau.globals.unpack, [expression]);
	} else {
		const addIterableToArrayBuilder = getAddIterableToArrayBuilder(state, node.expression, type);
		const arrayId = prereqs.pushToVar(luau.array(), "array");
		const lengthId = prereqs.pushToVar(luau.number(0), "length");
		prereqs.pushList(addIterableToArrayBuilder(prereqs, expression, arrayId, lengthId));
		return luau.call(luau.globals.unpack, [arrayId]);
	}
}

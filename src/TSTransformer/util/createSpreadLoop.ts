import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { createAssignmentExpression } from "TSTransformer/util/assignment";
import { breakIf } from "TSTransformer/util/breakIf";
import { convertToIndexableExpression } from "TSTransformer/util/convertToIndexableExpression";
import { getFixedTupleIds } from "TSTransformer/util/getFixedTupleIds";
import {
	isDefinitelyType,
	isGeneratorType,
	isIterableFunctionLuaTupleType,
	isIterableFunctionType,
	isIterableType,
	isMapType,
	isSetType,
	isSharedTableType,
	isStringType,
} from "TSTransformer/util/types";
import { valueToIdStr } from "TSTransformer/util/valueToIdStr";
import ts from "typescript";

export function addArray(
	prereqs: Prereqs,
	expression: luau.Expression,
	arrayId: luau.AnyIdentifier,
	lengthId: luau.AnyIdentifier,
	pendingElements: number,
	shouldUpdateLengthId: boolean,
) {
	const inputArray = prereqs.pushToVarIfNonId(expression, "array");
	let inputLength: luau.Expression = luau.unary("#", inputArray);
	if (shouldUpdateLengthId) {
		inputLength = prereqs.pushToVar(inputLength, valueToIdStr(inputArray) + "Length");
	}

	prereqs.push(
		luau.create(luau.SyntaxKind.CallStatement, {
			expression: luau.call(luau.globals.table.move, [
				inputArray,
				luau.number(1),
				inputLength,
				luau.binary(lengthId, "+", luau.number(pendingElements + 1)),
				arrayId,
			]),
		}),
	);

	if (shouldUpdateLengthId) {
		prereqs.push(
			luau.create(luau.SyntaxKind.Assignment, {
				left: lengthId,
				operator: "+=",
				right: inputLength,
			}),
		);
	}
}

export function createSpreadLoop(
	state: TransformState,
	prereqs: Prereqs,
	node: ts.Expression,
	expression: luau.Expression,
	arrayId: luau.AnyIdentifier,
	lengthId: luau.AnyIdentifier,
): luau.List<luau.Statement> {
	const type = state.getType(node);
	const body = new Prereqs();

	function append(value: luau.Expression) {
		createAssignmentExpression(body, lengthId, "+=", luau.number(1));
		const slot = luau.create(luau.SyntaxKind.ComputedIndexExpression, { expression: arrayId, index: lengthId });
		createAssignmentExpression(body, slot, "=", value);
	}

	function singleValue(name: string) {
		const value = luau.tempId(name);
		append(value);
		return luau.list.make(value);
	}

	let ids: luau.List<luau.AnyIdentifier>;
	if (isDefinitelyType(type, isStringType)) {
		ids = singleValue("char");
		expression = luau.call(luau.globals.string.gmatch, [expression, luau.globals.utf8.charpattern]);
	} else if (isDefinitelyType(type, isSetType(state))) {
		ids = singleValue("v");
	} else if (isDefinitelyType(type, isMapType(state)) || isDefinitelyType(type, isSharedTableType(state))) {
		const key = luau.tempId("k");
		const value = luau.tempId("v");
		ids = luau.list.make(key, value);
		append(luau.array([key, value]));
	} else if (isDefinitelyType(type, isIterableFunctionLuaTupleType(state))) {
		const elements = getFixedTupleIds(state, type);
		if (elements) {
			// a native loop passes the state and control values that stateless iterators like pairs() need
			ids = luau.list.make<luau.AnyIdentifier>(...elements);
			append(luau.array(elements));
		} else {
			const iterator = prereqs.pushToVar(expression, "iterFunc");
			const results = body.pushToVar(luau.array([luau.call(iterator)]), "results");

			// only the first return determines whether the iterator is done
			const first = luau.create(luau.SyntaxKind.ComputedIndexExpression, {
				expression: results,
				index: luau.number(1),
			});
			body.push(breakIf(luau.binary(first, "==", luau.nil())));
			append(results);
			return luau.list.make(
				luau.create(luau.SyntaxKind.WhileStatement, {
					condition: luau.bool(true),
					statements: body.statements,
				}),
			);
		}
	} else if (isDefinitelyType(type, isIterableFunctionType(state))) {
		ids = singleValue("result");
	} else if (isDefinitelyType(type, isGeneratorType(state))) {
		const result = luau.tempId("result");
		ids = luau.list.make(result);
		expression = luau.property(convertToIndexableExpression(expression), "next");
		body.push(breakIf(luau.property(result, "done")));
		append(luau.property(result, "value"));
	} else {
		if (isDefinitelyType(type, isIterableType(state))) {
			DiagnosticService.addDiagnostic(errors.noIterableIteration(node));
		} else if (type.isUnion()) {
			DiagnosticService.addDiagnostic(errors.noMacroUnion(node));
		} else {
			DiagnosticService.addDiagnostic(errors.noUnsupportedIteration(node));
		}
		return luau.list.make();
	}

	return luau.list.make(luau.create(luau.SyntaxKind.ForStatement, { ids, expression, statements: body.statements }));
}

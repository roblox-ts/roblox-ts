import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { convertToIndexableExpression } from "TSTransformer/util/convertToIndexableExpression";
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

type AddIterableToArrayBuilder = (
	prereqs: Prereqs,
	expression: luau.Expression,
	arrayId: luau.AnyIdentifier,
	lengthId: luau.AnyIdentifier,
) => luau.List<luau.Statement>;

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

function createForLoopArrayBuilder(
	valueName: string,
	getLoopExpression: (expression: luau.Expression) => luau.Expression = expression => expression,
): AddIterableToArrayBuilder {
	return (prereqs, expression, arrayId, lengthId) => {
		const result = luau.list.make<luau.Statement>();

		const valueId = luau.tempId(valueName);

		luau.list.push(
			result,
			luau.create(luau.SyntaxKind.ForStatement, {
				ids: luau.list.make(valueId),
				expression: getLoopExpression(expression),
				statements: luau.list.make(
					luau.create(luau.SyntaxKind.Assignment, {
						left: lengthId,
						operator: "+=",
						right: luau.number(1),
					}),
					luau.create(luau.SyntaxKind.Assignment, {
						left: luau.create(luau.SyntaxKind.ComputedIndexExpression, {
							expression: arrayId,
							index: lengthId,
						}),
						operator: "=",
						right: valueId,
					}),
				),
			}),
		);

		return result;
	};
}

const addString = createForLoopArrayBuilder("char", expression =>
	luau.call(luau.globals.string.gmatch, [expression, luau.globals.utf8.charpattern]),
);
const addSet = createForLoopArrayBuilder("v");
const addIterableFunction = createForLoopArrayBuilder("result");

const addMap: AddIterableToArrayBuilder = (prereqs, expression, arrayId, lengthId) => {
	const result = luau.list.make<luau.Statement>();

	const keyId = luau.tempId("k");
	const valueId = luau.tempId("v");
	luau.list.push(
		result,
		luau.create(luau.SyntaxKind.ForStatement, {
			ids: luau.list.make(keyId, valueId),
			expression,
			statements: luau.list.make<luau.Statement>(
				luau.create(luau.SyntaxKind.Assignment, {
					left: lengthId,
					operator: "+=",
					right: luau.number(1),
				}),
				luau.create(luau.SyntaxKind.Assignment, {
					left: luau.create(luau.SyntaxKind.ComputedIndexExpression, {
						expression: arrayId,
						index: lengthId,
					}),
					operator: "=",
					right: luau.array([keyId, valueId]),
				}),
			),
		}),
	);

	return result;
};

const addIterableFunctionLuaTuple: AddIterableToArrayBuilder = (prereqs, expression, arrayId, lengthId) => {
	const result = luau.list.make<luau.Statement>();

	const iterFuncId = prereqs.pushToVar(expression, "iterFunc");
	const valueId = luau.tempId("results");
	luau.list.push(
		result,
		luau.create(luau.SyntaxKind.WhileStatement, {
			condition: luau.bool(true),
			statements: luau.list.make<luau.Statement>(
				luau.create(luau.SyntaxKind.VariableDeclaration, {
					left: valueId,
					right: luau.array([luau.call(iterFuncId)]),
				}),
				luau.create(luau.SyntaxKind.IfStatement, {
					// later return values do not keep an iterator alive after its first return is nil
					condition: luau.binary(
						luau.create(luau.SyntaxKind.ComputedIndexExpression, {
							expression: valueId,
							index: luau.number(1),
						}),
						"==",
						luau.nil(),
					),
					statements: luau.list.make(luau.create(luau.SyntaxKind.BreakStatement, {})),
					elseBody: luau.list.make(),
				}),
				luau.create(luau.SyntaxKind.Assignment, {
					left: lengthId,
					operator: "+=",
					right: luau.number(1),
				}),
				luau.create(luau.SyntaxKind.Assignment, {
					left: luau.create(luau.SyntaxKind.ComputedIndexExpression, {
						expression: arrayId,
						index: lengthId,
					}),
					operator: "=",
					right: valueId,
				}),
			),
		}),
	);

	return result;
};

const addGenerator: AddIterableToArrayBuilder = (prereqs, expression, arrayId, lengthId) => {
	const result = luau.list.make<luau.Statement>();

	const iterId = luau.tempId("result");
	luau.list.push(
		result,
		luau.create(luau.SyntaxKind.ForStatement, {
			ids: luau.list.make<luau.AnyIdentifier>(iterId),
			expression: luau.property(convertToIndexableExpression(expression), "next"),
			statements: luau.list.make<luau.Statement>(
				luau.create(luau.SyntaxKind.IfStatement, {
					condition: luau.property(iterId, "done"),
					statements: luau.list.make(luau.create(luau.SyntaxKind.BreakStatement, {})),
					elseBody: luau.list.make(),
				}),
				luau.create(luau.SyntaxKind.Assignment, {
					left: lengthId,
					operator: "+=",
					right: luau.number(1),
				}),
				luau.create(luau.SyntaxKind.Assignment, {
					left: luau.create(luau.SyntaxKind.ComputedIndexExpression, {
						expression: arrayId,
						index: lengthId,
					}),
					operator: "=",
					right: luau.property(iterId, "value"),
				}),
			),
		}),
	);

	return result;
};

export function getAddIterableToArrayBuilder(
	state: TransformState,
	node: ts.Node,
	type: ts.Type,
): AddIterableToArrayBuilder {
	if (isDefinitelyType(type, isStringType)) {
		return addString;
	} else if (isDefinitelyType(type, isSetType(state))) {
		return addSet;
	} else if (isDefinitelyType(type, isMapType(state)) || isDefinitelyType(type, isSharedTableType(state))) {
		return addMap;
	} else if (isDefinitelyType(type, isIterableFunctionLuaTupleType(state))) {
		return addIterableFunctionLuaTuple;
	} else if (isDefinitelyType(type, isIterableFunctionType(state))) {
		return addIterableFunction;
	} else if (isDefinitelyType(type, isGeneratorType(state))) {
		return addGenerator;
	} else if (isDefinitelyType(type, isIterableType(state))) {
		DiagnosticService.addDiagnostic(errors.noIterableIteration(node));
		return () => luau.list.make();
	} else if (type.isUnion()) {
		DiagnosticService.addDiagnostic(errors.noMacroUnion(node));
		return () => luau.list.make();
	} else {
		DiagnosticService.addDiagnostic(errors.noUnsupportedIteration(node));
		return () => luau.list.make();
	}
}

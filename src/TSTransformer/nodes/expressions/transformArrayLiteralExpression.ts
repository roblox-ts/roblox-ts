import luau from "@roblox-ts/luau-ast";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { ensureTransformOrder } from "TSTransformer/util/ensureTransformOrder";
import { addArray, getAddIterableToArrayBuilder } from "TSTransformer/util/getAddIterableToArrayBuilder";
import { createArrayPointer, disableArrayInline } from "TSTransformer/util/pointer";
import { isArrayType, isDefinitelyType } from "TSTransformer/util/types";
import ts from "typescript";

export function transformArrayLiteralExpression(
	state: TransformState,
	prereqs: Prereqs,
	node: ts.ArrayLiteralExpression,
) {
	if (!node.elements.find(element => ts.isSpreadElement(element))) {
		return luau.array(ensureTransformOrder(state, prereqs, node.elements));
	}

	const ptr = createArrayPointer("array");
	const lengthId = luau.tempId("length");
	let pendingElements = 0;

	// the array pointer becomes an identifier once, when inline construction ends
	function initializeLengthId() {
		prereqs.push(
			luau.create(luau.SyntaxKind.VariableDeclaration, {
				left: lengthId,
				right: luau.unary("#", ptr.value),
			}),
		);
	}

	for (let i = 0; i < node.elements.length; i++) {
		const element = node.elements[i];
		if (ts.isSpreadElement(element)) {
			if (luau.isArray(ptr.value)) {
				disableArrayInline(prereqs, ptr);
				initializeLengthId();
			}
			assert(luau.isAnyIdentifier(ptr.value));

			const type = state.getType(element.expression);
			const spreadExp = transformExpression(state, prereqs, element.expression);
			if (isDefinitelyType(type, isArrayType(state))) {
				// table.move includes the pending offset in its destination without consuming it
				addArray(prereqs, spreadExp, ptr.value, lengthId, pendingElements, i < node.elements.length - 1);
			} else {
				const builder = getAddIterableToArrayBuilder(state, element.expression, type);
				const loop = builder(prereqs, spreadExp, ptr.value, lengthId);

				// fold pending elements into the length once, even for an empty iterable
				if (pendingElements > 0) {
					prereqs.push(
						luau.create(luau.SyntaxKind.Assignment, {
							left: lengthId,
							operator: "+=",
							right: luau.number(pendingElements),
						}),
					);
					pendingElements = 0;
				}
				prereqs.pushList(loop);
			}
		} else {
			const expressionPrereqs = new Prereqs();
			const expression = transformExpression(state, expressionPrereqs, element);
			if (luau.isArray(ptr.value) && !luau.list.isEmpty(expressionPrereqs.statements)) {
				disableArrayInline(prereqs, ptr);
				initializeLengthId();
			}
			if (luau.isArray(ptr.value)) {
				luau.list.push(ptr.value.members, expression);
			} else {
				prereqs.pushList(expressionPrereqs.statements);
				prereqs.push(
					luau.create(luau.SyntaxKind.Assignment, {
						left: luau.create(luau.SyntaxKind.ComputedIndexExpression, {
							expression: ptr.value,
							index: luau.binary(lengthId, "+", luau.number(pendingElements + 1)),
						}),
						operator: "=",
						right: expression,
					}),
				);
				pendingElements++;
			}
		}
	}

	return ptr.value;
}

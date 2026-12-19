import luau from "@roblox-ts/luau-ast";
import { TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { transformSpreadAssignment } from "TSTransformer/nodes/expressions/transformObjectLiteralExpression";
import { assignToMapPointer, createMapPointer, disableMapInline, MapPointer } from "TSTransformer/util/pointer";
import ts from "typescript";

function transformJsxAttribute(
	state: TransformState,
	prereqs: Prereqs,
	attribute: ts.JsxAttribute,
	attributesPtr: MapPointer,
) {
	let initializer: ts.Expression | undefined = attribute.initializer;
	if (initializer && ts.isJsxExpression(initializer)) {
		initializer = initializer.expression;
	}

	const initPrereqs = new Prereqs();
	const init = initializer ? transformExpression(state, initPrereqs, initializer) : luau.bool(true);

	if (!luau.list.isEmpty(initPrereqs.statements) && attribute !== attribute.parent.properties[0]) {
		disableMapInline(prereqs, attributesPtr);
	}
	prereqs.pushList(initPrereqs.statements);

	const text = ts.isIdentifier(attribute.name) ? attribute.name.text : ts.getTextOfJsxNamespacedName(attribute.name);
	const name = luau.string(text);
	assignToMapPointer(prereqs, attributesPtr, name, init);
}

export function transformJsxAttributes(state: TransformState, prereqs: Prereqs, attributes: ts.JsxAttributes) {
	const attributesPtr = createMapPointer("attributes");
	for (const attribute of attributes.properties) {
		if (ts.isJsxAttribute(attribute)) {
			transformJsxAttribute(state, prereqs, attribute, attributesPtr);
		} else {
			const inline = transformSpreadAssignment(state, prereqs, attributesPtr, attribute);
			if (inline) {
				return inline;
			}
		}
	}

	return attributesPtr.value;
}

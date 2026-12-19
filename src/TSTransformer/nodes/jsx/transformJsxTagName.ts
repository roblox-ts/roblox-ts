import luau from "@roblox-ts/luau-ast";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { convertToIndexableExpression } from "TSTransformer/util/convertToIndexableExpression";
import ts from "typescript";

export function transformJsxTagName(state: TransformState, prereqs: Prereqs, node: ts.JsxTagNameExpression) {
	// host component
	if (ts.isIdentifier(node)) {
		const firstChar = node.text[0];
		if (firstChar === firstChar.toLowerCase()) {
			return luau.string(node.text);
		}
	}

	if (ts.isPropertyAccessExpression(node)) {
		assert(ts.isIdentifier(node.name));
		return luau.property(
			convertToIndexableExpression(transformExpression(state, prereqs, node.expression)),
			node.name.text,
		);
	} else if (ts.isJsxNamespacedName(node)) {
		return luau.string(ts.getTextOfJsxNamespacedName(node));
	} else {
		return transformExpression(state, prereqs, node);
	}
}

import luau from "@roblox-ts/luau-ast";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformJsxAttributes } from "TSTransformer/nodes/jsx/transformJsxAttributes";
import { getJsxChildren, transformJsxChild } from "TSTransformer/nodes/jsx/transformJsxChildren";
import { transformJsxTagName } from "TSTransformer/nodes/jsx/transformJsxTagName";
import { transformEntityName } from "TSTransformer/nodes/transformEntityName";
import { convertToIndexableExpression } from "TSTransformer/util/convertToIndexableExpression";
import { ensureTransformOrder } from "TSTransformer/util/ensureTransformOrder";
import ts from "typescript";

export function transformJsx(
	state: TransformState,
	prereqs: Prereqs,
	node: ts.JsxElement | ts.JsxSelfClosingElement,
	tagName: ts.JsxTagNameExpression,
	attributes: ts.JsxAttributes,
	children: ReadonlyArray<ts.JsxChild>,
) {
	// jsxFactoryEntity seems to always be defined and will default to `React.createElement`
	const jsxFactoryEntity = state.resolver.getJsxFactoryEntity(node);
	assert(jsxFactoryEntity, "Expected jsxFactoryEntity to be defined");

	const createElementExpression = convertToIndexableExpression(transformEntityName(state, jsxFactoryEntity));

	// order all factory arguments together so child prerequisites also respect the tag and props
	const childNodes = getJsxChildren(children);
	const args =
		attributes.properties.length > 0 || childNodes.length > 0 ? [tagName, attributes, ...childNodes] : [tagName];
	const expressions = ensureTransformOrder(state, prereqs, args, (state, prereqs, arg) => {
		if (ts.isJsxTagNameExpression(arg)) {
			return transformJsxTagName(state, arg);
		}
		if (ts.isJsxAttributes(arg)) {
			return transformJsxAttributes(state, prereqs, arg);
		}
		return transformJsxChild(state, prereqs, arg);
	});

	return luau.call(createElementExpression, expressions);
}

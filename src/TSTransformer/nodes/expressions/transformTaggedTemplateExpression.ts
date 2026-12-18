import luau from "@roblox-ts/luau-ast";
import { TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { convertToIndexableExpression } from "TSTransformer/util/convertToIndexableExpression";
import { ensureTransformOrder } from "TSTransformer/util/ensureTransformOrder";
import { wrapReturnIfLuaTuple } from "TSTransformer/util/wrapReturnIfLuaTuple";
import ts from "typescript";

export function transformTaggedTemplateExpression(
	state: TransformState,
	prereqs: Prereqs,
	node: ts.TaggedTemplateExpression,
) {
	const tag = convertToIndexableExpression(transformExpression(state, prereqs, node.tag));
	const strings = new Array<luau.Expression>();
	let expressions: Array<luau.Expression> = [];

	if (ts.isTemplateExpression(node.template)) {
		strings.push(luau.string(node.template.head.text));
		for (const templateSpan of node.template.templateSpans) {
			strings.push(luau.string(templateSpan.literal.text));
		}

		expressions = ensureTransformOrder(
			state,
			prereqs,
			node.template.templateSpans.map(templateSpan => templateSpan.expression),
		);
	} else {
		strings.push(luau.string(node.template.text));
	}
	return wrapReturnIfLuaTuple(state, node, luau.call(tag, [luau.array(strings), ...expressions]));
}

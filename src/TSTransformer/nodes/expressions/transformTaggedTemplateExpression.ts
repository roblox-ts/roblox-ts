import luau from "@roblox-ts/luau-ast";
import { TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { convertToIndexableExpression } from "TSTransformer/util/convertToIndexableExpression";
import { ensureTransformOrder } from "TSTransformer/util/ensureTransformOrder";
import { wrapReturnIfLuaTuple } from "TSTransformer/util/wrapReturnIfLuaTuple";
import ts from "typescript";

export function transformTaggedTemplateExpression(
	state: TransformState,
	prereqs: Prereqs,
	node: ts.TaggedTemplateExpression,
) {
	const nodes: Array<ts.Expression> = [node.tag];
	const strings = new Array<luau.Expression>();

	if (ts.isTemplateExpression(node.template)) {
		strings.push(luau.string(node.template.head.text));
		for (const templateSpan of node.template.templateSpans) {
			strings.push(luau.string(templateSpan.literal.text));
			nodes.push(templateSpan.expression);
		}
	} else {
		strings.push(luau.string(node.template.text));
	}

	const [tag, ...expressions] = ensureTransformOrder(state, prereqs, nodes);
	const call = luau.call(convertToIndexableExpression(tag), [luau.array(strings), ...expressions]);
	return wrapReturnIfLuaTuple(state, node, call);
}

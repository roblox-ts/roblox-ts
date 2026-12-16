import luau from "@roblox-ts/luau-ast";
import { TransformState } from "TSTransformer";
import { createJsxString } from "TSTransformer/util/createJsxString";
import { createStringFromLiteral } from "TSTransformer/util/createStringFromLiteral";
import { decodeEntities } from "TSTransformer/util/fixupWhitespaceAndDecodeEntities";
import ts from "typescript";

export function transformStringLiteral(state: TransformState, node: ts.StringLiteral) {
	const quote = node.getText()[0] === "'" ? "'" : '"';

	// quoted JSX attributes decode entities but keep whitespace and backslashes literal
	if (ts.isJsxAttribute(node.parent)) {
		return createJsxString(decodeEntities(node.text), quote);
	}

	return luau.string(createStringFromLiteral(node), quote);
}

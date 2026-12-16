import { errors } from "Shared/diagnostics";
import { assert } from "Shared/util/assert";
import { findLastIndex } from "Shared/util/findLastIndex";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { TransformState } from "TSTransformer/classes/TransformState";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { createJsxString } from "TSTransformer/util/createJsxString";
import { ensureTransformOrder } from "TSTransformer/util/ensureTransformOrder";
import { fixupWhitespaceAndDecodeEntities } from "TSTransformer/util/fixupWhitespaceAndDecodeEntities";
import ts from "typescript";

export function transformJsxChildren(state: TransformState, prereqs: Prereqs, children: ReadonlyArray<ts.JsxChild>) {
	const lastJsxChildIndex = findLastIndex(
		children,
		child => !ts.isJsxText(child) || !child.containsOnlyTriviaWhiteSpaces,
	);

	for (let i = 0; i < lastJsxChildIndex; i++) {
		const child = children[i];
		if (ts.isJsxExpression(child) && child.dotDotDotToken) {
			DiagnosticService.addDiagnostic(errors.noPrecedingJsxSpreadElement(child));
		}
	}

	return ensureTransformOrder(
		state,
		prereqs,
		children
			// ignore jsx text that only contains whitespace
			.filter(v => !ts.isJsxText(v) || !v.containsOnlyTriviaWhiteSpaces)
			// ignore empty jsx expressions, i.e. `{}`
			.filter(v => !ts.isJsxExpression(v) || v.expression !== undefined),
		(state, prereqs, node) => {
			if (ts.isJsxText(node)) {
				const text = fixupWhitespaceAndDecodeEntities(node.text);
				assert(text !== undefined);
				return createJsxString(text);
			}
			return transformExpression(state, prereqs, node);
		},
	);
}

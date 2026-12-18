import { TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { validateTupleSignature } from "TSTransformer/util/validateLuaTuple";
import ts from "typescript";

export function transformTypeExpression(
	state: TransformState,
	prereqs: Prereqs,
	node:
		| ts.AsExpression
		| ts.NonNullExpression
		| ts.SatisfiesExpression
		| ts.TypeAssertion
		| ts.ExpressionWithTypeArguments,
) {
	if (ts.isExpressionWithTypeArguments(node)) {
		const type = state.typeChecker.getTypeAtLocation(node);
		for (const signature of [...type.getCallSignatures(), ...type.getConstructSignatures()]) {
			validateTupleSignature(state, node, signature);
		}
	}
	return transformExpression(state, prereqs, node.expression);
}

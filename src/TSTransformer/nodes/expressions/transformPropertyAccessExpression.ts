import luau from "@roblox-ts/luau-ast";
import { TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformOptionalChain } from "TSTransformer/nodes/transformOptionalChain";
import { addIndexDiagnostics } from "TSTransformer/util/addIndexDiagnostics";
import { convertToIndexableExpression } from "TSTransformer/util/convertToIndexableExpression";
import { tryMarkBuiltinMember } from "TSTransformer/util/evaluation/builtins";
import { getConstantValueLiteral } from "TSTransformer/util/getConstantValueLiteral";
import { skipUpwards } from "TSTransformer/util/traversal";
import { validateNotAnyType } from "TSTransformer/util/validateNotAny";
import ts from "typescript";

export function transformPropertyAccessExpressionInner(
	state: TransformState,
	prereqs: Prereqs,
	node: ts.PropertyAccessExpression,
	expression: luau.Expression,
) {
	// a in a.b
	validateNotAnyType(state, node.expression);

	const memberType = state.typeChecker.getNonOptionalType(state.getType(node));
	const receiverType = state.getType(node.expression);
	addIndexDiagnostics(state, node, memberType, receiverType);

	if (ts.isDeleteExpression(skipUpwards(node).parent)) {
		prereqs.push(
			luau.create(luau.SyntaxKind.Assignment, {
				left: luau.property(convertToIndexableExpression(expression), node.name.text),
				operator: "=",
				right: luau.nil(),
			}),
		);
		return luau.none();
	}

	const property = luau.property(convertToIndexableExpression(expression), node.name.text);
	tryMarkBuiltinMember(state, node, property);
	return property;
}

export function transformPropertyAccessExpression(
	state: TransformState,
	prereqs: Prereqs,
	node: ts.PropertyAccessExpression,
) {
	const constantValue = getConstantValueLiteral(state, node);
	if (constantValue) {
		return constantValue;
	}

	return transformOptionalChain(state, prereqs, node);
}

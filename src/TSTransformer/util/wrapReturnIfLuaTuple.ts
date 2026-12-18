import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { isUsedAsStatement } from "TSTransformer/util/isUsedAsStatement";
import { skipDownwards } from "TSTransformer/util/traversal";
import { isLuaTupleType } from "TSTransformer/util/types";
import { getValidatedSignature, hasSingleValueDeclaration } from "TSTransformer/util/validateLuaTuple";
import ts from "typescript";

export function wrapReturnIfLuaTuple(
	state: TransformState,
	node: ts.CallExpression | ts.TaggedTemplateExpression,
	exp: luau.Expression,
	isMacro = false,
) {
	const signature = getValidatedSignature(state, node);
	if (!signature) {
		return exp;
	}
	let type = state.typeChecker.getNonOptionalType(signature.getReturnType());
	const tuple = isLuaTupleType(state);

	// an optional receiver can skip the call without changing the callee's return convention
	if (ts.isOptionalChain(node) && type.isUnion() && type.types.some(tuple)) {
		const signatures = state.getType(node.expression).getNonNullableType().getCallSignatures();
		const target = signatures.find(s => s.declaration === signature.declaration);
		if (target && tuple(target.getReturnType())) {
			type = target.getReturnType();
		}
	}

	if (!tuple(type)) {
		if (type.isUnion() && type.types.some(tuple)) {
			if (isMacro) {
				// a missing table.remove result must still supply a single nil
				if (luau.isCall(exp) && !isUsedAsStatement(node)) {
					return luau.create(luau.SyntaxKind.ParenthesizedExpression, { expression: exp });
				}
				return exp;
			}
			DiagnosticService.addDiagnostic(errors.noMixedLuaTupleReturn(node));
		}
		return exp;
	}

	const callee = skipDownwards(ts.isCallExpression(node) ? node.expression : node.tag);
	if (!luau.isCall(exp) || hasSingleValueDeclaration(state, signature, callee)) {
		DiagnosticService.addDiagnostic(errors.noLuaTupleTypeArgument(node));
		return exp;
	}

	// tuple consumers can use the array members directly without materializing a table
	return luau.array([exp]);
}

export function getTupleCall(value: luau.Expression) {
	if (luau.isArray(value) && luau.list.isNonEmpty(value.members) && value.members.head === value.members.tail) {
		const call = value.members.head.value;
		if (luau.isCall(call)) {
			return call;
		}
	}
}

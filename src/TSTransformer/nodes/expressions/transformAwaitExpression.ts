import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { isBitwiseOperator } from "TSTransformer/util/bitwise";
import { isUsedAsStatement } from "TSTransformer/util/isUsedAsStatement";
import { skipDownwards, skipUpwards } from "TSTransformer/util/traversal";
import { isLuaTupleType } from "TSTransformer/util/types";
import ts from "typescript";

export function transformAwaitExpression(state: TransformState, prereqs: Prereqs, node: ts.AwaitExpression) {
	const value = transformExpression(state, prereqs, skipDownwards(node.expression));

	// an outer assertion can change the stored type without changing how the promise resolves
	const type = state.typeChecker.getTypeAtLocation(node);
	const tuple = isLuaTupleType(state);
	if (tuple(type)) {
		const input = state.getType(node.expression);
		if (tuple(input)) {
			return value;
		}

		// a stored tuple is already a table, only the promise alternative needs to be packed
		if (input.isUnion() && input.types.some(tuple)) {
			const id = prereqs.pushToVarIfNonId(value);
			return luau.create(luau.SyntaxKind.IfExpression, {
				condition: luau.call(luau.property(state.TS(node, "Promise"), "is"), [id]),
				expression: luau.array([luau.call(state.TS(node, "await"), [id])]),
				alternative: id,
			});
		}
		return luau.array([luau.call(state.TS(node, "await"), [value])]);
	}

	if (type.isUnion() && type.types.some(tuple)) {
		DiagnosticService.addDiagnostic(errors.noMixedLuaTupleReturn(node));
	}

	// Luau expands calls at the end of argument, return and table lists
	const call = luau.call(state.TS(node, "await"), [value]);
	const parent = skipUpwards(node).parent;
	if (
		isUsedAsStatement(node) ||
		ts.isVoidExpression(parent) ||
		ts.isVariableDeclaration(parent) ||
		// bitwise operators lower to calls and a comma expression forwards its right operand
		(ts.isBinaryExpression(parent) &&
			!ts.isCommaExpression(parent) &&
			!isBitwiseOperator(parent.operatorToken.kind))
	) {
		return call;
	}
	return luau.create(luau.SyntaxKind.ParenthesizedExpression, { expression: call });
}

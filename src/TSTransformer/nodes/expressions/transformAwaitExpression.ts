import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { skipDownwards } from "TSTransformer/util/traversal";
import { isLuaTupleType } from "TSTransformer/util/types";
import ts from "typescript";

// a branching recursive Promise can produce fresh types on every path
const MAX_PROMISE_TYPES = 32;

function isResultUnused(node: ts.Expression): boolean {
	const parent = node.parent;
	if (
		ts.isOuterExpression(parent) ||
		(ts.isConditionalExpression(parent) && parent.condition !== node) ||
		(ts.isBinaryExpression(parent) &&
			parent.right === node &&
			(ts.isCommaExpression(parent) || ts.isLogicalOrCoalescingBinaryExpression(parent)))
	) {
		return isResultUnused(parent);
	}
	return ts.expressionResultIsUnused(node);
}

export function transformAwaitExpression(state: TransformState, prereqs: Prereqs, node: ts.AwaitExpression) {
	const checker = state.typeChecker;

	function someAlternative(type: ts.Type, check: (type: ts.Type) => boolean): boolean {
		// the base constraint of Pair | Awaited<U> can be unknown, hiding the explicit Pair
		if (type.isUnion()) {
			return type.types.some(part => someAlternative(part, check));
		}

		const parameter =
			type.isTypeParameter() &&
			type.symbol &&
			ts.getDeclarationOfKind<ts.TypeParameterDeclaration>(type.symbol, ts.SyntaxKind.TypeParameter);
		const constraint =
			parameter && parameter.constraint
				? checker.getTypeFromTypeNode(parameter.constraint)
				: type.getConstraint();
		return constraint && constraint !== type ? someAlternative(constraint, check) : check(type);
	}

	// inspect each resolved type before Awaited<T> can hide its constraint
	const tuple = isLuaTupleType(state);
	const seen = new Set<ts.Type>();
	function resolvesTuple(type: ts.Type): boolean {
		const result = checker.getPromisedTypeOfPromise(type);
		if (!result || seen.has(result)) {
			return false;
		}
		seen.add(result);
		return someAlternative(result, part => tuple(part) || (seen.size < MAX_PROMISE_TYPES && resolvesTuple(part)));
	}

	if (!isResultUnused(node) && someAlternative(state.getType(node.expression), resolvesTuple)) {
		DiagnosticService.addDiagnostic(errors.noAwaitLuaTuple(node));
	}

	return luau.call(state.TS(node, "await"), [transformExpression(state, prereqs, skipDownwards(node.expression))]);
}

import { errors } from "Shared/diagnostics";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { callbackContext, returnsLuaTuple } from "TSTransformer/util/returnsLuaTuple";
import { skipDownwards, skipUpwards } from "TSTransformer/util/traversal";
import { getTypeArguments, isDefinitelyRobloxType, isObjectType } from "TSTransformer/util/types";
import ts from "typescript";

// when both types expose callbacks, all overloads must agree on the number of results
function incompatibleCallbacks(state: TransformState, actual: ReadonlyArray<ts.Signature>, target: ts.Type) {
	return target.getCallSignatures().some(expected => {
		if (expected.getReturnType().flags & ts.TypeFlags.Void) {
			return false;
		}
		const multiple = returnsLuaTuple(state, expected);
		return actual.some(signature => returnsLuaTuple(state, signature) !== multiple);
	});
}

export function validateTupleAssignment(state: TransformState, node: ts.Node, source: ts.Type, target: ts.Type) {
	const checker = state.typeChecker;
	const seen = new Set<string>();

	// an empty path identifies the callback itself
	function findMismatch(source: ts.Type, target: ts.Type, parents: Array<ts.Type>): string | undefined {
		source = source.getNonNullableType();
		target = target.getNonNullableType();
		if (source === target) {
			return;
		}
		const signatures = source.getCallSignatures();
		if (signatures.length) {
			return incompatibleCallbacks(state, signatures, target) ? "" : undefined;
		}

		// engine types share their declared members, even when a subclass is passed as a base
		if (
			!isObjectType(source) ||
			!isObjectType(target) ||
			(isDefinitelyRobloxType(state, source) && isDefinitelyRobloxType(state, target))
		) {
			return;
		}

		// shared subtrees need only one comparison per assignment
		const key = source.id + ":" + target.id;
		if (seen.has(key)) {
			return;
		}
		seen.add(key);

		// like TypeScript's recursion check, allow descent into existing type arguments
		// but stop if the same declaration keeps producing new instantiations
		if (
			parents.some(
				parent =>
					parent.id <= source.id &&
					checker.getRecursionIdentity(parent) === checker.getRecursionIdentity(source),
			)
		) {
			return;
		}
		parents = [...parents, source];

		for (const kind of [ts.IndexKind.Number, ts.IndexKind.String]) {
			const actual = checker.getIndexTypeOfType(source, kind);
			const expected = checker.getIndexTypeOfType(target, kind);
			if (actual && expected && findMismatch(actual, expected, parents) !== undefined) {
				return kind === ts.IndexKind.Number ? "[number]" : "[string]";
			}
		}
		if (checker.isArrayType(source)) {
			return;
		}

		for (const field of source.getProperties()) {
			// explicit initializers are checked directly, only inherited spread fields need a second look
			if (field.valueDeclaration?.parent === node) {
				continue;
			}
			const expected = checker.getTypeOfPropertyOfContextualType(target, field.escapedName);
			if (expected) {
				const path = findMismatch(checker.getTypeOfSymbol(field), expected, parents);
				if (path !== undefined) {
					return path ? field.name + "." + path : field.name;
				}
			}
		}
	}

	const field = findMismatch(source, target, []);
	if (field !== undefined) {
		DiagnosticService.addDiagnostic(
			field ? errors.noTupleCallbackMismatch(node, field) : errors.noImplicitTupleCallback(node),
		);
	}
}

export function validateTupleCallback(state: TransformState, node: ts.Expression, type: ts.Type) {
	if (
		skipDownwards(node) !== node ||
		ts.isConditionalExpression(node) ||
		ts.isArrowFunction(node) ||
		ts.isFunctionExpression(node) ||
		ts.isSpreadAssignment(node.parent) ||
		(ts.isArrayLiteralExpression(node) && !node.elements.some(ts.isSpreadElement)) ||
		(ts.isObjectLiteralExpression(node) && !node.properties.some(ts.isSpreadAssignment))
	) {
		return;
	}

	const checker = state.typeChecker;
	if (ts.isSpreadElement(node)) {
		const call = node.parent;
		assert(!ts.isArrayLiteralExpression(call) && call.arguments);
		const signature = checker.getResolvedSignature(call);
		assert(signature);
		const start = call.arguments.indexOf(node);
		const spread = state.getType(node.expression);
		const elements = checker.isTupleType(spread) ? getTypeArguments(state, spread) : [type];
		for (const [index, actual] of elements.entries()) {
			validateTupleAssignment(state, node, actual, checker.getParameterType(signature, start + index));
		}
		return;
	}

	if (isObjectType(type) || type.isUnionOrIntersection() || type.getCallSignatures().length) {
		const target = callbackContext(state, node) ?? type;
		const source = skipUpwards(node) === node ? type : checker.getTypeAtLocation(node);
		if (source !== target) {
			validateTupleAssignment(state, node, source, target);
		}
	}
}

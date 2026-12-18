import { errors } from "Shared/diagnostics";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { callbackContext, returnsLuaTuple } from "TSTransformer/util/returnsLuaTuple";
import { skipDownwards, skipUpwards } from "TSTransformer/util/traversal";
import { getTypeArguments, isDefinitelyRobloxType, isDefinitelyType, isObjectType } from "TSTransformer/util/types";
import ts from "typescript";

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

		// a union can hide members or combine callbacks with different return conventions
		if (source.isUnion()) {
			return ts.firstDefined(source.types, member => findMismatch(member, target, parents));
		}
		if (!isDefinitelyType(source, isObjectType)) {
			return;
		}
		if (target.isUnion()) {
			return ts.firstDefined(target.types, member =>
				checker.isTypeAssignableTo(source, member) ? findMismatch(source, member, parents) : undefined,
			);
		}

		const signatures = source.getCallSignatures();
		if (signatures.length) {
			for (const expected of target.getCallSignatures()) {
				if (expected.getReturnType().flags & ts.TypeFlags.Void) {
					continue;
				}
				const multiple = returnsLuaTuple(state, expected);
				if (signatures.some(actual => returnsLuaTuple(state, actual) !== multiple)) {
					return "";
				}
			}
			return;
		}

		if (!isDefinitelyType(target, isObjectType)) {
			return;
		}
		// engine subclasses share their declared members with their bases
		if (isDefinitelyRobloxType(state, source) && isDefinitelyRobloxType(state, target)) {
			return;
		}

		// skip repeated pairs and stop expanding recursive generic declarations
		const key = source.id + ":" + target.id;
		const identity = checker.getRecursionIdentity(source);
		if (seen.has(key) || parents.some(t => t.id <= source.id && checker.getRecursionIdentity(t) === identity)) {
			return;
		}
		seen.add(key);
		parents = [...parents, source];

		// fixed tuples expose each position below, combining them loses which callback belongs where
		const tuple = checker.isTupleType(source) ? (source as ts.TupleTypeReference).target : undefined;
		if (!tuple || tuple.combinedFlags & ts.ElementFlags.Variable) {
			for (const kind of [ts.IndexKind.Number, ts.IndexKind.String]) {
				const actual = checker.getIndexTypeOfType(source, kind);
				const expected = checker.getIndexTypeOfType(target, kind);
				if (actual && expected && findMismatch(actual, expected, parents) !== undefined) {
					return kind === ts.IndexKind.Number ? "[number]" : "[string]";
				}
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
		ts.isFunctionExpressionOrArrowFunction(node) ||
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

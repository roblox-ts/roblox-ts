import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { skipDownwards, skipUpwards } from "TSTransformer/util/traversal";
import { isIterableFunctionType, isLuaTupleType, isPossiblyType, isUndefinedType } from "TSTransformer/util/types";
import ts from "typescript";

// instantiating a generic return type with LuaTuple does not change its implementation
export function returnsLuaTuple(state: TransformState, signature: ts.Signature) {
	const declaration = signature.declaration;

	// native iterators expose their yield type through IterableFunction<T>
	if (
		declaration &&
		ts.isCallSignatureDeclaration(declaration) &&
		isIterableFunctionType(state)(state.getType(declaration.parent))
	) {
		return isLuaTupleType(state)(signature.getReturnType());
	}
	const original =
		declaration && ts.isFunctionLike(declaration)
			? state.typeChecker.getSignatureFromDeclaration(declaration)
			: undefined;
	return isLuaTupleType(state)((original ?? signature).getReturnType());
}

export function callReturnsLuaTuple(state: TransformState, call: ts.CallExpression) {
	const signature = state.typeChecker.getResolvedSignature(call);
	assert(signature);
	return returnsLuaTuple(state, signature);
}

function hasContext(state: TransformState, object: ts.ObjectLiteralExpression | ts.ArrayLiteralExpression) {
	const value = skipUpwards(object);
	assert(ts.isExpression(value));
	return state.typeChecker.getContextualType(value) !== undefined;
}

export function callbackContext(state: TransformState, node: ts.Expression): ts.Type | undefined {
	const value = skipUpwards(node);
	assert(ts.isExpression(value));
	const parent = value.parent;

	if (ts.isConditionalExpression(parent) && parent.condition !== value) {
		return callbackContext(state, parent) ?? state.getType(parent);
	}

	// a satisfies check can contextually type a field without changing the object's inferred type
	if (
		((ts.isPropertyAssignment(parent) || ts.isShorthandPropertyAssignment(parent)) &&
			!hasContext(state, parent.parent)) ||
		(ts.isArrayLiteralExpression(parent) && !hasContext(state, parent))
	) {
		return undefined;
	}

	return state.typeChecker.getContextualType(value);
}

function checkOverloads(
	state: TransformState,
	node: ts.Node,
	signatures: ReadonlyArray<ts.Signature>,
	implementation: ts.Signature,
) {
	const multiple = returnsLuaTuple(state, implementation);
	if (signatures.some(signature => returnsLuaTuple(state, signature) !== multiple)) {
		DiagnosticService.addDiagnostic(errors.noTupleOverloadMismatch(node));
	}
}

// an explicit function literal can produce the expected values directly
function contextualCallbackSignature(state: TransformState, node: ts.Node) {
	let target: ts.Type | undefined;
	if (ts.isMethodDeclaration(node) && ts.isObjectLiteralExpression(node.parent) && hasContext(state, node.parent)) {
		target = state.typeChecker.getContextualTypeForObjectLiteralElement(node);
	} else if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
		target = callbackContext(state, node) ?? state.getType(node);
	}
	const signatures = target?.getNonNullableType().getCallSignatures();
	if (signatures && signatures.length > 1) {
		checkOverloads(state, node, signatures, signatures[0]);
	}
	return signatures?.[0];
}

export function functionReturnsLuaTuple(state: TransformState, expression: ts.Expression) {
	const fn = ts.findAncestor(expression.parent, ts.isFunctionLikeDeclaration);
	assert(fn);
	const signature = contextualCallbackSignature(state, fn) ?? state.typeChecker.getSignatureFromDeclaration(fn);
	assert(signature);
	return returnsLuaTuple(state, signature);
}

export function validateTupleOverloads(state: TransformState, fn: ts.FunctionDeclaration | ts.MethodDeclaration) {
	if (!fn.name || !state.typeChecker.isImplementationOfOverload(fn)) {
		return;
	}
	const implementation = state.typeChecker.getSignatureFromDeclaration(fn);
	assert(implementation);
	checkOverloads(state, fn.name, state.getType(fn.name).getCallSignatures(), implementation);
}

export function getMultiReturnCall(state: TransformState, node: ts.Expression, expression: luau.Expression) {
	const call = luau.isParenthesizedExpression(expression) ? expression.expression : expression;
	const receiver = skipDownwards(node);
	return luau.isCall(call) && ts.isCallExpression(receiver) && callReturnsLuaTuple(state, receiver)
		? call
		: undefined;
}

// declaration emit can erase the generic signature of a returned closure
export function validateTupleExport(state: TransformState, symbol: ts.Symbol) {
	const decl = symbol.valueDeclaration;
	if (decl && ts.isVariableDeclaration(decl) && !decl.type) {
		const type = state.typeChecker.getTypeOfSymbol(symbol);
		const signature = ts.singleOrUndefined(type.getNonNullableType().getCallSignatures());
		if (signature && isLuaTupleType(state)(signature.getReturnType()) && !returnsLuaTuple(state, signature)) {
			// a named generic callback can survive declaration emit unchanged
			const emitted = state.typeChecker.typeToTypeNode(type, decl, ts.NodeBuilderFlags.NoTruncation);
			if (emitted && ts.isFunctionTypeNode(emitted)) {
				DiagnosticService.addDiagnostic(errors.noInferredTupleExport(decl.name));
			}
		}
	}
}

// Luau's default upper bound can stop at a nil before the last value
export function unpackTuple(state: TransformState, type: ts.Type, value: luau.Expression) {
	const length = state.typeChecker.getTypeOfPropertyOfType(type, "length");
	const element = type.getNumberIndexType();
	const args: Array<luau.Expression> = [value];
	if (length && length.isNumberLiteral() && element && isPossiblyType(element, isUndefinedType)) {
		args.push(luau.number(1), luau.number(length.value));
	}
	return luau.call(luau.globals.unpack, args);
}

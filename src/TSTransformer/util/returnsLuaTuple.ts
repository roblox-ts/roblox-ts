import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { skipDownwards, skipUpwards } from "TSTransformer/util/traversal";
import {
	getFirstDefinedSymbol,
	getTypeArguments,
	isIterableFunctionType,
	isLuaTupleType,
	isObjectType,
	isPossiblyType,
	isUndefinedType,
} from "TSTransformer/util/types";
import ts from "typescript";

// instantiating a generic return type with LuaTuple does not change its implementation
function returnsLuaTuple(state: TransformState, signature: ts.Signature) {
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

function callbackSignature(type: ts.Type) {
	return ts.singleOrUndefined(type.getNonNullableType().getCallSignatures());
}

function callbackContext(state: TransformState, node: ts.Expression): ts.Type | undefined {
	const value = skipUpwards(node);
	assert(ts.isExpression(value));
	const parent = value.parent;

	if (ts.isConditionalExpression(parent) && parent.condition !== value) {
		// a macro sees the callback selected by the conditional, including its actual return convention
		return callbackContext(state, parent) ?? state.getType(parent);
	}

	// a satisfies check can contextually type a field without changing the object's inferred type
	if (ts.isPropertyAssignment(parent) || ts.isShorthandPropertyAssignment(parent)) {
		const object = skipUpwards(parent.parent);
		if (ts.isExpression(object) && !state.typeChecker.getContextualType(object)) {
			return undefined;
		}
	}

	if (ts.isCallExpression(parent) && parent.arguments[0] === value && !ts.isFunctionLike(node)) {
		const symbol = getFirstDefinedSymbol(state, state.getType(parent.expression));
		if (symbol && state.services.macroManager.capturesCallbackResult(symbol)) {
			return undefined;
		}
	}
	return state.typeChecker.getContextualType(value);
}

// an explicit function literal can produce the expected values directly
function contextualCallbackSignature(state: TransformState, node: ts.Node) {
	if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
		return callbackSignature(callbackContext(state, node) ?? state.getType(node));
	}
}

export function callbackReturnsLuaTuple(state: TransformState, callback: ts.Expression) {
	const inline = contextualCallbackSignature(state, skipDownwards(callback));
	if (inline) {
		return returnsLuaTuple(state, inline);
	}
	const type = ts.isSpreadElement(callback)
		? getTypeArguments(state, state.getType(callback.expression))[0]
		: state.getType(callback);
	return type.getCallSignatures().some(signature => returnsLuaTuple(state, signature));
}

export function functionReturnsLuaTuple(state: TransformState, expression: ts.Expression) {
	const fn = ts.findAncestor(expression.parent, ts.isFunctionLikeDeclaration);
	assert(fn);
	const signature = contextualCallbackSignature(state, fn) ?? state.typeChecker.getSignatureFromDeclaration(fn);
	assert(signature);
	const multiple = returnsLuaTuple(state, signature);
	if (
		fn.name &&
		state.typeChecker.isImplementationOfOverload(fn) &&
		state
			.getType(fn.name)
			.getCallSignatures()
			.some(overload => returnsLuaTuple(state, overload) !== multiple)
	) {
		DiagnosticService.addDiagnostic(errors.noTupleOverloadMismatch(fn.name));
	}
	return multiple;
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
		const signature = callbackSignature(state.typeChecker.getTypeOfSymbol(symbol));
		if (signature && isLuaTupleType(state)(signature.getReturnType()) && !returnsLuaTuple(state, signature)) {
			DiagnosticService.addDiagnostic(errors.noInferredTupleExport(decl.name));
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

function incompatibleCallbacks(state: TransformState, actual: ts.Type, target: ts.Signature | undefined) {
	if (!target || target.getReturnType().flags & ts.TypeFlags.Void) {
		return false;
	}
	const source = callbackSignature(actual);
	return source && returnsLuaTuple(state, source) !== returnsLuaTuple(state, target);
}

export function validateTupleCallback(state: TransformState, node: ts.Expression, type: ts.Type) {
	if (
		skipDownwards(node) !== node ||
		ts.isConditionalExpression(node) ||
		ts.isArrowFunction(node) ||
		ts.isFunctionExpression(node)
	) {
		return;
	}
	const checker = state.typeChecker;
	if (callbackSignature(type)) {
		const context = callbackContext(state, node) ?? type;

		// a type assertion cannot change the number of values a function returns
		const actual = checker.getTypeAtLocation(node);
		if (actual !== context && incompatibleCallbacks(state, actual, callbackSignature(context))) {
			DiagnosticService.addDiagnostic(errors.noImplicitTupleCallback(node));
		}
		return;
	}

	// individual properties of a fresh object are checked at their initializers
	if (
		!isObjectType(type) ||
		ts.isSpreadAssignment(node.parent) ||
		(ts.isObjectLiteralExpression(node) && !node.properties.some(ts.isSpreadAssignment))
	) {
		return;
	}
	const target = checker.getContextualType(node);
	if (!target || type === target || !isObjectType(target)) {
		return;
	}
	for (const field of target.getProperties()) {
		if (!(field.flags & ts.SymbolFlags.Property)) {
			continue;
		}
		const expected = callbackSignature(checker.getTypeOfSymbol(field));
		if (!expected) {
			continue;
		}
		const actual = checker.getTypeOfPropertyOfType(type, field.name);
		if (actual && incompatibleCallbacks(state, actual, expected)) {
			DiagnosticService.addDiagnostic(errors.noTupleCallbackMismatch(node, field.name));
		}
	}
}

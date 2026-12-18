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

export function callbackContext(
	state: TransformState,
	node: ts.Expression | ts.MethodDeclaration,
): ts.Type | undefined {
	const value = skipUpwards(node);
	const parent = value.parent;
	if (ts.isConditionalExpression(parent) && parent.condition !== value) {
		// only a contextual type can change the convention of members inside a literal
		const context = callbackContext(state, parent);
		return ts.isArrayLiteralExpression(value) || ts.isObjectLiteralExpression(value)
			? context
			: (context ?? state.getType(parent));
	}

	// satisfies can contextually type a member without changing its exposed type
	const literal =
		ts.isPropertyAssignment(parent) || ts.isShorthandPropertyAssignment(parent) ? parent.parent : parent;
	if (
		(ts.isArrayLiteralExpression(literal) || ts.isObjectLiteralExpression(literal)) &&
		!callbackContext(state, literal)
	) {
		return;
	}

	if (ts.isMethodDeclaration(value)) {
		return state.typeChecker.getContextualTypeForObjectLiteralElement(value);
	}
	assert(ts.isExpression(value));
	return state.typeChecker.getContextualType(value);
}

// inline functions implement the contextual signatures, declarations have their own implementation
function checkedSignature(state: TransformState, node: ts.Node, type: ts.Type, implementation?: ts.Signature) {
	const signatures = type.getNonNullableType().getCallSignatures();
	const signature = implementation ?? signatures[0];
	if (
		signatures.some(
			other => other !== signature && returnsLuaTuple(state, other) !== returnsLuaTuple(state, signature),
		)
	) {
		DiagnosticService.addDiagnostic(errors.noTupleOverloadMismatch(node));
	}
	return signature;
}

export function functionReturnsLuaTuple(state: TransformState, expression: ts.Expression) {
	const fn = ts.findAncestor(expression.parent, ts.isFunctionLikeDeclaration);
	assert(fn);
	const contextual =
		ts.isFunctionExpressionOrArrowFunction(fn) || ts.isObjectLiteralMethod(fn)
			? checkedSignature(state, fn, callbackContext(state, fn) ?? state.getType(fn))
			: undefined;
	const signature = contextual ?? state.typeChecker.getSignatureFromDeclaration(fn);
	assert(signature);
	return returnsLuaTuple(state, signature);
}

export function validateTupleOverloads(state: TransformState, fn: ts.FunctionDeclaration | ts.MethodDeclaration) {
	if (fn.name && state.typeChecker.isImplementationOfOverload(fn)) {
		checkedSignature(state, fn.name, state.getType(fn.name), state.typeChecker.getSignatureFromDeclaration(fn));
	}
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

import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { isConstantReference } from "TSTransformer/util/evaluation/facts";
import { skipDownwards, skipUpwards } from "TSTransformer/util/traversal";
import {
	getFirstDefinedSymbol,
	getTypeArguments,
	isIterableFunctionLuaTupleType,
	isLuaTupleType,
	isPossiblyType,
	isUndefinedType,
} from "TSTransformer/util/types";
import ts from "typescript";

// instantiating a generic return type with LuaTuple does not change its implementation
function returnsLuaTuple(state: TransformState, signature: ts.Signature) {
	const declaration = signature.declaration;
	const original =
		declaration && ts.isFunctionLike(declaration)
			? state.typeChecker.getSignatureFromDeclaration(declaration)
			: undefined;
	return isLuaTupleType(state)((original ?? signature).getReturnType());
}

export function callReturnsLuaTuple(state: TransformState, call: ts.CallExpression) {
	const signature = state.typeChecker.getResolvedSignature(call);
	assert(signature);
	// native iterators expose their yield type through IterableFunction<T>
	return (
		returnsLuaTuple(state, signature) ||
		(!!signature.declaration &&
			ts.isCallSignatureDeclaration(signature.declaration) &&
			isIterableFunctionLuaTupleType(state)(state.getType(call.expression)))
	);
}

// literals and conditional branches can emit the expected convention directly
function contextualCallbackSignature(state: TransformState, node: ts.Node) {
	const value = skipUpwards(node);
	if (
		(ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isConditionalExpression(node)) &&
		ts.isExpression(value) &&
		(ts.isCallExpression(value.parent) || ts.isNewExpression(value.parent))
	) {
		const context = state.typeChecker.getContextualType(value);
		return context && ts.singleOrUndefined(context.getCallSignatures());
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
		const signature = ts.singleOrUndefined(state.typeChecker.getTypeOfSymbol(symbol).getCallSignatures());
		if (signature && isLuaTupleType(state)(signature.getReturnType()) && !returnsLuaTuple(state, signature)) {
			DiagnosticService.addDiagnostic(errors.noInferredTupleExport(decl.name));
		}
	}
}

// an existing object cannot adapt its callback fields without changing its identity
export function validateTupleCallbackFields(state: TransformState, call: ts.CallExpression) {
	const checker = state.typeChecker;
	const signature = checker.getResolvedSignature(call);
	assert(signature);
	if (!signature.target || !checker.getTypeArgumentsForResolvedSignature(signature)?.some(isLuaTupleType(state))) {
		return;
	}

	for (const arg of call.arguments) {
		// individual properties of a fresh object are adapted at their initializers
		const value = skipDownwards(arg);
		if (ts.isObjectLiteralExpression(value) && !value.properties.some(ts.isSpreadAssignment)) {
			continue;
		}
		const source = state.getType(arg);
		const target = checker.getContextualType(arg);
		if (!target || source === target || !(target.flags & ts.TypeFlags.Object)) {
			continue;
		}
		for (const field of target.getProperties()) {
			const expected = ts.singleOrUndefined(checker.getTypeOfSymbol(field).getCallSignatures());
			if (!expected || !isLuaTupleType(state)(expected.getReturnType())) {
				continue;
			}
			const actual = checker.getTypeOfPropertyOfType(source, field.name);
			if (
				actual &&
				actual.getCallSignatures().some(sig => returnsLuaTuple(state, sig) !== returnsLuaTuple(state, expected))
			) {
				DiagnosticService.addDiagnostic(errors.noTupleCallbackMismatch(arg, field.name));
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

export function adaptTupleCallback(
	state: TransformState,
	prereqs: Prereqs,
	node: ts.Expression,
	type: ts.Type,
	expression: luau.Expression,
) {
	const source = ts.singleOrUndefined(type.getCallSignatures());
	if (
		!source ||
		skipDownwards(node) !== node ||
		ts.isConditionalExpression(node) ||
		contextualCallbackSignature(state, node)
	) {
		return expression;
	}
	const value = skipUpwards(node);
	assert(ts.isExpression(value));
	const parent = value.parent;
	const context =
		state.typeChecker.getContextualType(value) ??
		(ts.isConditionalExpression(parent) && parent.condition !== value ? state.getType(parent) : undefined);
	const target = context && ts.singleOrUndefined(context.getCallSignatures());
	if (!target || source === target || target.getReturnType().flags & ts.TypeFlags.Void) {
		return expression;
	}
	const tuple = isLuaTupleType(state);
	if (!tuple(source.getReturnType()) && !tuple(target.getReturnType())) {
		return expression;
	}
	const multiple = returnsLuaTuple(state, source);
	if (multiple === returnsLuaTuple(state, target)) {
		return expression;
	}
	if (ts.isCallExpression(parent)) {
		const symbol = getFirstDefinedSymbol(state, state.getType(parent.expression));
		if (symbol && state.services.macroManager.getPropertyCallMacro(symbol)) {
			return expression;
		}
	}
	const fn =
		luau.isIdentifier(expression) && isConstantReference(expression)
			? expression
			: prereqs.pushToVar(expression, "callback");
	const call = luau.call(fn, [luau.create(luau.SyntaxKind.VarArgsLiteral, {})]);
	return luau.create(luau.SyntaxKind.FunctionExpression, {
		parameters: luau.list.make(),
		hasDotDotDot: true,
		statements: luau.list.make(
			luau.create(luau.SyntaxKind.ReturnStatement, {
				expression: multiple ? luau.array([call]) : unpackTuple(state, target.getReturnType(), call),
			}),
		),
	});
}

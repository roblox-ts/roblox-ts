import luau from "@roblox-ts/luau-ast";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { isStoredValueMacro } from "TSTransformer/macros/propertyCallMacros";
import { isTupleMacro } from "TSTransformer/nodes/statements/transformReturnStatement";
import { getOriginalSymbolOfNode } from "TSTransformer/util/getOriginalSymbolOfNode";
import { isAncestorOf, skipDownwards } from "TSTransformer/util/traversal";
import { getFirstDefinedSymbol, isLuaTupleType } from "TSTransformer/util/types";
import ts from "typescript";

export enum TupleCallKind {
	Unknown,
	Multiple,
	Stored,
}

function returnsStoredValue(state: TransformState, call: ts.CallExpression) {
	const symbol = getFirstDefinedSymbol(state, state.getType(call.expression));
	const { macroManager } = state.services;
	const macro = symbol && (macroManager.getCallMacro(symbol) ?? macroManager.getPropertyCallMacro(symbol));
	return macro && isStoredValueMacro(macro);
}

// a const object can still escape or have its fields reassigned
function isLocalCallback(state: TransformState, property: ts.PropertyAssignment | ts.MethodDeclaration) {
	const binding = property.parent.parent;
	if (
		!ts.isVariableDeclaration(binding) ||
		!ts.isVarConst(binding) ||
		!ts.isIdentifier(binding.name) ||
		ts.getCombinedModifierFlags(binding) & ts.ModifierFlags.Export
	) {
		return false;
	}
	return !ts.FindAllReferences.Core.eachSymbolReferenceInFile(
		binding.name,
		state.typeChecker,
		binding.getSourceFile(),
		reference => {
			const access = reference.parent;
			return (
				!ts.isAccessExpression(access) ||
				access.expression !== reference ||
				!ts.isCallExpression(access.parent) ||
				access.parent.expression !== access ||
				getOriginalSymbolOfNode(state.typeChecker, access)?.valueDeclaration !== property
			);
		},
	);
}

// the resolved signature gives the producer's type before any assertions at the call site
function getCallSignature(state: TransformState, call: ts.CallExpression) {
	const signature = state.typeChecker.getResolvedSignature(call);
	assert(signature);
	return signature;
}

export function getTupleCallKind(state: TransformState, call: ts.CallExpression) {
	const type = getCallSignature(state, call).getReturnType();
	if (!isLuaTupleType(state)(state.typeChecker.getNonNullableType(type))) {
		return TupleCallKind.Unknown;
	}
	return returnsStoredValue(state, call) ? TupleCallKind.Stored : getReturnKind(state, call.expression);
}

// Luau parentheses discard later returns. Strip them only when the producer proves it is safe
export function getMultiReturnCall(state: TransformState, node: ts.Expression, expression: luau.Expression) {
	const call = luau.isParenthesizedExpression(expression) ? expression.expression : expression;
	if (!luau.isCall(call)) {
		return undefined;
	}

	const receiver = skipDownwards(node);
	const kind = ts.isCallExpression(receiver) ? getTupleCallKind(state, receiver) : TupleCallKind.Unknown;
	if (kind === TupleCallKind.Unknown) {
		const type = state.typeChecker.getNonOptionalType(state.getType(node));
		return call === expression && !ts.isNonNullChain(node) && isLuaTupleType(state)(type) ? call : undefined;
	}
	return kind === TupleCallKind.Multiple ? call : undefined;
}

export function getCallbackReturnKind(state: TransformState, callback: ts.Expression) {
	const signature = ts.singleOrUndefined(state.getType(callback).getCallSignatures());
	const type = signature?.getReturnType();
	return type && (type.isTypeParameter() || isLuaTupleType(state)(state.typeChecker.getNonNullableType(type)))
		? getReturnKind(state, callback)
		: TupleCallKind.Unknown;
}

// the same signature can return multiple values or a single table from a generic function
function getReturnKind(state: TransformState, expression: ts.Expression): TupleCallKind {
	const value = skipDownwards(expression);
	if (ts.isExpressionWithTypeArguments(value)) {
		return getReturnKind(state, value.expression);
	}

	const { typeChecker } = state;
	let fn: ts.Node = getOriginalSymbolOfNode(typeChecker, value)?.valueDeclaration ?? value;
	if (ts.isCallExpression(value)) {
		// only follow a closure defined inside its factory, never a borrowed signature
		const signature = getCallSignature(state, value);
		const factory = signature.declaration;
		const closure = ts.singleOrUndefined(signature.getReturnType().getCallSignatures())?.declaration;
		if (!factory || !closure || !isAncestorOf(factory, closure)) {
			return TupleCallKind.Unknown;
		}
		fn = closure;
	}

	// a structural type can borrow a module's signature without using its implementation
	if (ts.isAccessExpression(value) && !ts.isPropertyAssignment(fn) && !ts.isMethodDeclaration(fn)) {
		const receiver = getOriginalSymbolOfNode(typeChecker, value.expression);
		if (!receiver || !(receiver.flags & ts.SymbolFlags.ValueModule)) {
			return TupleCallKind.Unknown;
		}
	}

	const cache = state.multiTransformState.tupleReturnKinds;
	const cached = cache.get(fn);
	if (cached !== undefined) {
		return cached;
	}
	// recursive calls cannot prove their own return convention
	cache.set(fn, TupleCallKind.Unknown);
	let kind = TupleCallKind.Unknown;
	if (ts.isVariableDeclaration(fn) && ts.isVarConst(fn) && fn.initializer) {
		kind = getReturnKind(state, fn.initializer);
	} else if (ts.isPropertyAssignment(fn) && isLocalCallback(state, fn)) {
		kind = getReturnKind(state, fn.initializer);
	} else if (
		ts.isFunctionLikeDeclaration(fn) &&
		fn.body &&
		(!ts.isMethodDeclaration(fn) || isLocalCallback(state, fn))
	) {
		kind = inspectBody(state, fn.body, fn.flags);
	}
	cache.set(fn, kind);
	return kind;
}

function inspectBody(state: TransformState, body: ts.ConciseBody, flags: ts.NodeFlags) {
	function returned(expression: ts.Expression) {
		const value = skipDownwards(expression);
		const tuple = isLuaTupleType(state)(state.getType(expression));
		if (ts.isCallExpression(value)) {
			if (isTupleMacro(state, value)) {
				return TupleCallKind.Multiple;
			}
			// only an unwrapped call forwards the callee's return values directly
			if (!ts.isOptionalChain(value) && !returnsStoredValue(state, value)) {
				if (isLuaTupleType(state)(state.typeChecker.getTypeAtLocation(value))) {
					return getReturnKind(state, value.expression);
				}
				return tuple ? TupleCallKind.Multiple : TupleCallKind.Unknown;
			}
		}
		return tuple ? TupleCallKind.Multiple : TupleCallKind.Stored;
	}

	if (!ts.isBlock(body)) {
		return returned(body);
	}
	if (flags & ts.NodeFlags.HasImplicitReturn) {
		return TupleCallKind.Unknown;
	}
	let kind: TupleCallKind | undefined;
	ts.forEachReturnStatement(body, statement => {
		const next = statement.expression ? returned(statement.expression) : TupleCallKind.Unknown;
		kind = kind === undefined || next === kind ? next : TupleCallKind.Unknown;
		return kind === TupleCallKind.Unknown;
	});
	return kind ?? TupleCallKind.Unknown;
}

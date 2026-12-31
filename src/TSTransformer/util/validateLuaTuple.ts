import { errors } from "Shared/diagnostics";
import { assert } from "Shared/util/assert";
import { getOrSetDefault } from "Shared/util/getOrSetDefault";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { getTypeArguments, isLuaTupleType, walkTypes } from "TSTransformer/util/types";
import ts from "typescript";

// specializing a generic cannot change how many values its implementation returns
function introducesTuple(state: TransformState, from: ts.Type, to: ts.Type) {
	const tuple = isLuaTupleType(state);
	return tuple(to) && !tuple(from);
}

// LuaTuple<T> is the intersection of T and the nominal tuple marker
function getTupleParameter(state: TransformState, type: ts.Type) {
	if (type.isIntersection() && type.types.length === 2 && isLuaTupleType(state)(type)) {
		return type.types.find(part => part.isTypeParameter());
	}
}

// match alternatives by declaration, since instantiation can reorder a union
function getUnionPairs(from: ts.UnionType, to: ts.Type) {
	if (to.isUnion() && from.types.length === to.types.length) {
		const targets = new Map(to.types.map(t => [t.symbol, t]));
		if (targets.size === to.types.length) {
			return from.types.map(t => [t, t.symbol && targets.get(t.symbol)] as const);
		}
	}
}

// TypeScript can infer the entire branded union for T in () => LuaTuple<T>
// only accept it when no other input relies on T as a single value
function isCallbackTupleParameter(state: TransformState, signature: ts.Signature, parameter: ts.TypeParameter) {
	const checker = state.typeChecker;
	const target = signature.target;
	assert(target);

	// declarations in another alias are outside the parameter's scope, so check for unchanged types first
	function references(input: ts.Symbol, resolved?: ts.Symbol) {
		if (resolved && checker.getTypeOfSymbol(input) === checker.getTypeOfSymbol(resolved)) {
			return false;
		}
		return !input.valueDeclaration || checker.isTypeParameterPossiblyReferenced(parameter, input.valueDeclaration);
	}

	// the receiver and constrained arguments can also pass T to a single-value consumer
	function hasOtherInputs(source: ts.Signature, resolved: ts.Signature) {
		return (
			(source.thisParameter && references(source.thisParameter, resolved.thisParameter)) ||
			source.declaration?.typeParameters?.some(t => checker.isTypeParameterPossiblyReferenced(parameter, t))
		);
	}

	function isTupleCallback(type: ts.Type, resolved: ts.Type) {
		type = type.getNonNullableType();
		resolved = resolved.getNonNullableType();

		// a union exposes only the members shared by all of its alternatives
		return type.isUnion()
			? getUnionPairs(type, resolved)?.every(([part, other]) => other && isTupleCallbackPart(part, other))
			: isTupleCallbackPart(type, resolved);
	}

	function isTupleCallbackPart(type: ts.Type, resolved: ts.Type) {
		const callbacks = type.getCallSignatures();
		const after = resolved.getCallSignatures();
		return (
			callbacks.length > 0 &&
			callbacks.length === after.length &&
			type.getConstructSignatures().length === 0 &&
			checker.getIndexInfosOfType(type).length === 0 &&
			!type.getProperties().some(p => references(p, resolved.getProperty(p.name))) &&
			callbacks.every(
				(callback, i) =>
					getTupleParameter(state, callback.getReturnType()) === parameter &&
					!hasOtherInputs(callback, after[i]) &&
					!callback.parameters.some((arg, j) => references(arg, after[i].parameters[j])),
			)
		);
	}

	// a variadic slot can expand to a stored callback, even inside a conditional type
	function isForwardedSpread(type: ts.Type, flags: ts.ElementFlags) {
		if (!(flags & ts.ElementFlags.Variadic)) {
			return false;
		}
		if (type.isTypeParameter()) {
			return true;
		}

		const value = ts.getObjectFlags(type) & ts.ObjectFlags.Mapped && (type as ts.MappedType).declaration.type;
		if (!value) {
			return false;
		}

		// pcall and xpcall use T only for the number of error slots
		if (!checker.isTypeParameterPossiblyReferenced(parameter, value)) {
			return true;
		}

		// inspect the mapped value before indexing so a conditional first slot cannot be hidden by the number index
		const declared = checker.getTypeFromTypeNode(value);
		const item = declared.isTypeParameter() ? type.getNumberIndexType() : declared;
		return !!(
			item &&
			item.flags & ts.TypeFlags.IndexedAccess &&
			(item as ts.IndexedAccessType).objectType === parameter
		);
	}

	function everyResultSlot(type: ts.Type, check?: (item: ts.Type, flags: ts.ElementFlags) => boolean) {
		return (type.isUnion() ? type.types : [type]).every(part => {
			const row =
				part.isIntersection() && part.types.find((t): t is ts.TupleTypeReference => checker.isTupleType(t));
			if (!row) {
				return false;
			}
			return checker.getTypeArguments(row).every((item, i) => {
				return (
					item.flags & (ts.TypeFlags.Primitive | ts.TypeFlags.Never) ||
					check?.(item, row.target.elementFlags[i])
				);
			});
		});
	}

	// after expansion a callback must already promise its return convention and expose only scalar results
	function isResultCallback(item: ts.Type) {
		const decl = item.symbol?.declarations?.[0];
		if (!decl || !ts.isFunctionTypeNode(decl) || decl.parameters.length || decl.typeParameters) {
			return false;
		}
		const result = checker.getTypeFromTypeNode(decl.type);
		return (
			!!(result.flags & ts.TypeFlags.Primitive) ||
			(isLuaTupleType(state)(result) && everyResultSlot(item.getCallSignatures()[0].getReturnType()))
		);
	}

	if (hasOtherInputs(target, signature)) {
		return false;
	}

	let found = false;
	for (const [i, input] of target.parameters.entries()) {
		if (!references(input)) {
			continue;
		}
		const resolved = checker.getTypeOfSymbol(signature.parameters[i]);
		if (!isTupleCallback(checker.getTypeOfSymbol(input), resolved)) {
			return false;
		}
		found = true;
	}

	const from = target.getReturnType();
	const to = signature.getReturnType();
	return (
		found &&
		(from === to ||
			getTupleParameter(state, from) === parameter ||
			(isLuaTupleType(state)(from) &&
				(everyResultSlot(from, isForwardedSpread) || everyResultSlot(to, isResultCallback))) ||
			isTupleCallback(from, to))
	);
}

export function getMemberType(state: TransformState, receiver: ts.Type, node: ts.Node) {
	if (ts.isPropertyAccessExpression(node)) {
		node = node.name;
	}
	if (ts.isPropertyName(node) && !ts.isComputedPropertyName(node)) {
		return state.typeChecker.getTypeOfPropertyOfType(receiver, node.text);
	}
	if (ts.isElementAccessExpression(node) || ts.isComputedPropertyName(node)) {
		const key = state.getType(ts.isElementAccessExpression(node) ? node.argumentExpression : node.expression);
		if (key.isStringLiteral() || key.isNumberLiteral()) {
			return state.typeChecker.getTypeOfPropertyOfType(receiver, String(key.value));
		}
	}
}

export function hasSingleValueDeclaration(
	state: TransformState,
	signature: ts.Signature,
	callee: ts.Node,
	receiverType?: ts.Type,
) {
	const declaration = signature.declaration;
	const original = ts.isFunctionLike(declaration) && getDeclarationSignature(state, declaration).getReturnType();
	if (!original || isLuaTupleType(state)(original)) {
		return false;
	}
	if (ts.isFunctionLikeDeclaration(declaration) || original.flags & ts.TypeFlags.IndexedAccess) {
		return true;
	}

	// a member can inherit a lookup like Read<T[K]> through an ordinary type parameter
	if (original.isTypeParameter()) {
		const receiver = (
			receiverType ?? (ts.isAccessExpression(callee) ? state.getType(callee.expression) : undefined)
		)?.getNonNullableType();
		if (receiver && ts.getObjectFlags(receiver) & ts.ObjectFlags.Reference) {
			const member = getMemberType(state, (receiver as ts.TypeReference).target, callee)?.getNonNullableType();
			return member
				?.getCallSignatures()
				.concat(member.getConstructSignatures())
				.some(s => s.declaration === declaration && s.getReturnType().flags & ts.TypeFlags.IndexedAccess);
		}
	}
	return false;
}

export function isPromiseType(state: TransformState, type: ts.Type) {
	return (type as ts.TypeReference).target === state.typeChecker.getPromiseType();
}

function widensPromiseTuple(state: TransformState, from: ts.Type, to: ts.Type) {
	from = unwrapOptional(from);
	to = unwrapOptional(to);
	if (!isPromiseType(state, from) || !isPromiseType(state, to)) {
		return false;
	}
	const source = state.typeChecker.getAwaitedType(from);
	const target = state.typeChecker.getAwaitedType(to);
	return source && target && !(target.flags & ts.TypeFlags.AnyOrUnknown) && introducesTuple(state, target, source);
}

function incompatibleReturns(state: TransformState, from: ts.Type, to: ts.Type) {
	const tuple = isLuaTupleType(state);
	return (
		from !== to &&
		!(from.flags & ts.TypeFlags.Never) &&
		!(to.flags & (ts.TypeFlags.Void | ts.TypeFlags.Never | ts.TypeFlags.Any)) &&
		(tuple(from) !== tuple(to) || widensPromiseTuple(state, from, to))
	);
}

function incompatibleCallbackReturns(state: TransformState, from: ts.Type, to: ts.Type) {
	if (from === to) {
		return false;
	}
	const source = ts.singleOrUndefined(from.getNonNullableType().getCallSignatures());
	const target = ts.singleOrUndefined(to.getNonNullableType().getCallSignatures());
	return source && target && incompatibleReturns(state, source.getReturnType(), target.getReturnType());
}

function incompatibleSignatures(state: TransformState, source: ts.Signature, target: ts.Signature) {
	const from = source.getReturnType();
	const to = target.getReturnType();
	if (incompatibleReturns(state, from, to) || incompatibleCallbackReturns(state, from, to)) {
		return true;
	}

	// assigning a generic function can specialize it without a call or an explicit type argument
	if (source.typeParameters && specializesTuple(state, from, to)) {
		return true;
	}

	// callback arguments flow from the caller to the implementation
	return source.parameters.some((_, i) => {
		const parameter = state.typeChecker.getParameterType(source, i);
		const argument = state.typeChecker.getParameterType(target, i);
		return (
			(source.typeParameters && parameter.isTypeParameter() && introducesTuple(state, parameter, argument)) ||
			incompatibleCallbackReturns(state, argument, parameter)
		);
	});
}

function incompatibleCallback(state: TransformState, from: ts.Type, to: ts.Type) {
	if (from === to) {
		return false;
	}

	function compare(source: ReadonlyArray<ts.Signature>, target: ReadonlyArray<ts.Signature>) {
		// one implementation must satisfy every overload, while a caller can select one matching overload
		if (source.length === 1) {
			return target.some(s => incompatibleSignatures(state, source[0], s));
		}
		return (
			source.length > 1 && target.length === 1 && source.every(s => incompatibleSignatures(state, s, target[0]))
		);
	}

	from = from.getNonNullableType();
	const calls = from.getCallSignatures();
	const constructors = from.getConstructSignatures();
	if (calls.length === 0 && constructors.length === 0) {
		return false;
	}
	to = to.getNonNullableType();
	return compare(calls, to.getCallSignatures()) || compare(constructors, to.getConstructSignatures());
}

function isStructuredType(type: ts.Type) {
	return (type.flags & ts.TypeFlags.StructuredType) !== 0;
}

function unwrapOptional(type: ts.Type) {
	return type.isUnion() && type.types.some(isStructuredType) ? type.getNonNullableType() : type;
}

// bound expanding generics independently for each declaration
const MAX_SPECIALIZATIONS_PER_DECLARATION = 8;

// follow type arguments and anonymous results without expanding classes, interfaces or mapped types
function specializesTuple(state: TransformState, source: ts.Type, target: ts.Type) {
	const checked = new Map<ts.Symbol | ts.Type, Array<[ts.Type, ts.Type]>>();

	function compareArgs(from: ReadonlyArray<ts.Type>, to: ReadonlyArray<ts.Type>) {
		return from.some((arg, i) => to[i] && visit(arg, to[i]));
	}

	function visit(from: ts.Type, to: ts.Type): boolean {
		if (from === to || from.flags & ts.TypeFlags.Never) {
			return false;
		}
		if (introducesTuple(state, from, to)) {
			return true;
		}
		from = unwrapOptional(from);
		to = unwrapOptional(to);
		if (!isStructuredType(from) || !isStructuredType(to)) {
			return false;
		}

		// a recursive factory can produce infinitely many fresh types for a single declaration
		const flags = ts.getObjectFlags(from);
		const owner = (flags & ts.ObjectFlags.Reference ? from.aliasSymbol : from.symbol) ?? from;
		const pairs = getOrSetDefault(checked, owner, () => []);
		if (pairs.length >= MAX_SPECIALIZATIONS_PER_DECLARATION) {
			return !!incompatibleCallbackReturns(state, from, to);
		}
		if (pairs.some(([a, b]) => a === from && b === to)) {
			return false;
		}
		pairs.push([from, to]);

		if (from.isUnion() && getUnionPairs(from, to)?.some(([part, other]) => other && visit(part, other))) {
			return true;
		}

		// an alias like Api<T, K> = Box<T[K]> can hide a second substitution
		// in LuaTuple<T> the signature already specifies multiple returns
		if (
			from.aliasSymbol === to.aliasSymbol &&
			from.aliasTypeArguments &&
			to.aliasTypeArguments &&
			!getTupleParameter(state, from) &&
			compareArgs(from.aliasTypeArguments, to.aliasTypeArguments)
		) {
			return true;
		}

		if (from.symbol === to.symbol && flags & ts.getObjectFlags(to) & ts.ObjectFlags.Reference) {
			// an inferred async result can be Promise<P> where P itself becomes a promise
			if (widensPromiseTuple(state, to, from)) {
				return true;
			}
			return compareArgs(getTypeArguments(state, from), getTypeArguments(state, to));
		} else if (flags & ts.ObjectFlags.Anonymous) {
			const before = ts.singleOrUndefined(from.getCallSignatures());
			const after = ts.singleOrUndefined(to.getCallSignatures());
			return before && after
				? visit(before.getReturnType(), after.getReturnType())
				: from.getProperties().some(p => {
						// a plain data property never changes how many values are returned
						const type = state.typeChecker.getTypeOfSymbol(p);
						const resolved =
							isStructuredType(type) && state.typeChecker.getTypeOfPropertyOfType(to, p.name);
						return resolved && visit(type, resolved);
					});
		}
		return false;
	}

	return visit(source, target);
}

export function validateTupleAssignment(state: TransformState, node: ts.Node, from: ts.Type, to: ts.Type) {
	const widens = widensPromiseTuple(state, from, to);
	if (widens || incompatibleCallback(state, from, to)) {
		DiagnosticService.addDiagnosticWithCache(
			node,
			widens ? errors.noPromiseTupleWidening(node) : errors.noLuaTupleCallback(node),
			state.multiTransformState.isReportedByNoLuaTupleCallback,
		);
	}
}

export function getDeclarationSignature(state: TransformState, node: ts.SignatureDeclaration) {
	const signature = state.typeChecker.getSignatureFromDeclaration(node);
	assert(signature);
	return signature;
}

export function getFunctionReturnType(state: TransformState, node: ts.SignatureDeclaration) {
	const type = getDeclarationSignature(state, node).getReturnType();
	if (ts.isAsyncFunction(node)) {
		const resolved = state.typeChecker.getAwaitedType(type);
		assert(resolved);
		return resolved;
	}
	return type;
}

function validatePromiseTuple(state: TransformState, node: ts.Node, type: ts.Type) {
	if (!isLuaTupleType(state)(type)) {
		return;
	}

	// Promise adopts its first value if it is a promise, discarding the other results
	const first = state.typeChecker.getTypeOfPropertyOfType(type, "0") ?? type.getNumberIndexType();
	assert(first);

	let adopts = false;
	walkTypes(first, part => {
		adopts ||= isPromiseType(state, part);
	});
	if (adopts) {
		DiagnosticService.addDiagnostic(errors.noPromiseFirstLuaTuple(node));
	}
}

export function validateTupleDeclaration(state: TransformState, node: ts.FunctionLikeDeclaration) {
	const checker = state.typeChecker;
	const type = getFunctionReturnType(state, node);
	if (ts.isAsyncFunction(node)) {
		validatePromiseTuple(state, node, type);
	}
	const tuple = isLuaTupleType(state);
	if (type.isUnion() && !tuple(type) && type.types.some(tuple)) {
		DiagnosticService.addDiagnostic(errors.noMixedLuaTupleReturn(node));
	}
	if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && checker.isImplementationOfOverload(node)) {
		const signature = getDeclarationSignature(state, node);
		if (
			state
				.getType(node)
				.getCallSignatures()
				.some(s => incompatibleSignatures(state, signature, s))
		) {
			DiagnosticService.addDiagnostic(errors.noLuaTupleCallback(node));
		}
	}
}

export type TupleCall = ts.CallExpression | ts.NewExpression | ts.TaggedTemplateExpression;

export function validateTupleSignature(
	state: TransformState,
	node: TupleCall | ts.ExpressionWithTypeArguments,
	signature: ts.Signature,
) {
	const target = signature.target;
	const args = state.typeChecker.getTypeArgumentsForResolvedSignature(signature);
	if (!target || !args) {
		return true;
	}
	const parameters = target.typeParameters;
	assert(parameters);
	if (
		args.some((arg, i) => {
			const parameter = parameters[i];
			const constraint = parameter.getConstraint();
			return (
				(introducesTuple(state, parameter, arg) && !isCallbackTupleParameter(state, signature, parameter)) ||
				(constraint && incompatibleCallback(state, arg, constraint))
			);
		}) ||
		specializesTuple(state, target.getReturnType(), signature.getReturnType())
	) {
		DiagnosticService.addDiagnostic(errors.noLuaTupleTypeArgument(node));
		return false;
	}

	// type arguments can introduce a promise into the first slot of a generic result
	const type = signature.getReturnType();
	if (isPromiseType(state, type)) {
		validatePromiseTuple(state, node, getTypeArguments(state, type)[0]);
	}
	return true;
}

export function getValidatedSignature(state: TransformState, node: TupleCall) {
	const signature = state.typeChecker.getResolvedSignature(node);
	assert(signature);
	if (validateTupleSignature(state, node, signature)) {
		return signature;
	}
}

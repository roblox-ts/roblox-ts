import { SYMBOL_NAMES, TransformState } from "TSTransformer";
import { skipDownwards } from "TSTransformer/util/traversal";
import { getFirstDefinedSymbol, getTypeArguments, isLuaTupleType } from "TSTransformer/util/types";
import ts from "typescript";

function everyReturn(body: ts.ConciseBody, test: (value: ts.Expression) => boolean) {
	return ts.isBlock(body)
		? !ts.forEachReturnStatement(body, statement => !statement.expression || !test(statement.expression))
		: test(body);
}

export function isTupleMacro(state: TransformState, expression: ts.CallExpression) {
	const symbol = getFirstDefinedSymbol(state, state.getType(expression.expression));
	if (symbol && symbol === state.services.macroManager.getSymbolOrThrow(SYMBOL_NAMES.$tuple)) {
		return true;
	}
	return false;
}

// a LuaTuple signature alone can hide a generic call returning a stored table
export function returnsTupleValues(state: TransformState, receiver: ts.Expression) {
	const call = skipDownwards(receiver);
	if (!ts.isCallExpression(call) || !isLuaTupleType(state)(state.typeChecker.getTypeAtLocation(call))) {
		return false;
	}

	const declaration = state.typeChecker.getSymbolAtLocation(skipDownwards(call.expression))?.valueDeclaration;
	const fn =
		declaration && ts.isVariableDeclaration(declaration) && ts.isVarConst(declaration)
			? declaration.initializer
			: declaration;
	if (!fn || !(ts.isFunctionDeclaration(fn) || ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) || !fn.body) {
		return false;
	}

	return everyReturn(fn.body, expression => {
		const value = skipDownwards(expression);
		return ts.isCallExpression(value) && isTupleMacro(state, value);
	});
}

export function reducerReturnsTupleValues(state: TransformState, argument: ts.Expression) {
	const type = ts.isSpreadElement(argument)
		? getTypeArguments(state, state.getType(argument.expression))[0]
		: state.getType(argument);
	const [signature, overload] = type.getCallSignatures();
	if (!signature || overload || !isLuaTupleType(state)(signature.getReturnType())) {
		return false;
	}

	const fn = signature.declaration;
	if (!fn || !ts.isFunctionLikeDeclaration(fn) || !fn.body) {
		return false;
	}

	// stored tuple expressions are unpacked on return, but forwarded calls can already return a table
	return everyReturn(fn.body, expression => {
		const value = skipDownwards(expression);
		if (ts.isCallExpression(value)) {
			return isTupleMacro(state, value) || returnsTupleValues(state, value);
		}
		return isLuaTupleType(state)(state.getType(expression));
	});
}

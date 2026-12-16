import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { isTupleMacro } from "TSTransformer/nodes/statements/transformReturnStatement";
import { STORED_VALUE_MACROS } from "TSTransformer/nodes/transformMacroCall";
import { transformOptionalChain } from "TSTransformer/nodes/transformOptionalChain";
import { addIndexDiagnostics } from "TSTransformer/util/addIndexDiagnostics";
import { addOneIfArrayType } from "TSTransformer/util/addOneIfArrayType";
import { convertToIndexableExpression } from "TSTransformer/util/convertToIndexableExpression";
import { createStringIndexExpression } from "TSTransformer/util/createStringIndexExpression";
import { tryMarkBuiltinMember } from "TSTransformer/util/evaluation/builtins";
import { effectsCommute, getEffects, isLateRead, joinEffects, NO_EFFECTS } from "TSTransformer/util/evaluation/effects";
import { getConstantValueLiteral } from "TSTransformer/util/getConstantValueLiteral";
import { offset } from "TSTransformer/util/offset";
import { skipDownwards, skipUpwards } from "TSTransformer/util/traversal";
import {
	getFirstDefinedSymbol,
	isDefinitelyType,
	isLuaTupleType,
	isMixedStringType,
	isStringType,
} from "TSTransformer/util/types";
import { validateNotAnyType } from "TSTransformer/util/validateNotAny";
import ts from "typescript";

// a LuaTuple signature alone can hide a generic call returning a stored table
function returnsTupleValues(state: TransformState, receiver: ts.Expression) {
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

	function returnsTuple(expression: ts.Expression) {
		const value = skipDownwards(expression);
		return ts.isCallExpression(value) && isTupleMacro(state, value);
	}

	return ts.isBlock(fn.body)
		? !ts.forEachReturnStatement(fn.body, statement => !statement.expression || !returnsTuple(statement.expression))
		: returnsTuple(fn.body);
}

function returnsStoredValue(state: TransformState, call: ts.CallExpression) {
	const symbol = getFirstDefinedSymbol(state, state.getType(call.expression));
	const { macroManager } = state.services;
	const macro = symbol && (macroManager.getCallMacro(symbol) ?? macroManager.getPropertyCallMacro(symbol));
	return macro && STORED_VALUE_MACROS.has(macro);
}

export function transformElementAccessExpressionInner(
	state: TransformState,
	prereqs: Prereqs,
	node: ts.ElementAccessExpression,
	expression: luau.Expression,
) {
	// a in a[b]
	validateNotAnyType(state, node.expression);
	// b in a[b]
	validateNotAnyType(state, node.argumentExpression);

	const receiverType = state.typeChecker.getNonOptionalType(state.getType(node.expression));
	const memberType = state.typeChecker.getNonOptionalType(state.getType(node));
	addIndexDiagnostics(state, node, memberType, receiverType);

	const indexPrereqs = new Prereqs();
	const index = transformExpression(state, indexPrereqs, node.argumentExpression);

	// optional chains already guard this access against nil
	const nonNullableType = state.typeChecker.getNonNullableType(receiverType);
	if (isDefinitelyType(nonNullableType, isStringType)) {
		return createStringIndexExpression(
			prereqs,
			expression,
			{ expression: index, prereqs: indexPrereqs.statements },
			state.getType(node.argumentExpression),
		);
	}

	if (isMixedStringType(nonNullableType)) {
		DiagnosticService.addDiagnostic(errors.noMixedStringIndex(node));
		return luau.none();
	}

	// Luau parentheses truncate multiple returns before select or capture
	const inner = luau.isParenthesizedExpression(expression) ? expression.expression : expression;
	// an asserted optional call has historically supplied a single value to the index
	const assertedChain = ts.isNonNullChain(node.expression);
	const tupleCall =
		!assertedChain &&
		luau.isCall(inner) &&
		(inner === expression ? isLuaTupleType(state)(receiverType) : returnsTupleValues(state, node.expression));
	if (tupleCall) {
		expression = inner;
	}

	// select(index, call()) evaluates the index before the call
	const indexRunsFirst = tupleCall || isLateRead(expression);
	const capture = !effectsCommute(
		getEffects(expression),
		joinEffects(getEffects(indexPrereqs.statements), indexRunsFirst ? getEffects(index) : NO_EFFECTS),
	);
	if (capture) {
		// stored tuples are already tables, but ambiguous calls still use the existing capture convention
		const receiver = skipDownwards(node.expression);
		if (
			tupleCall ||
			(!assertedChain &&
				ts.isCallExpression(receiver) &&
				isLuaTupleType(state)(receiverType) &&
				!returnsStoredValue(state, receiver))
		) {
			expression = luau.array([expression]);
		}

		expression = prereqs.pushToVar(expression, "exp");
	}
	prereqs.pushList(indexPrereqs.statements);

	if (tupleCall && !capture) {
		// wrap in select() if it isn't the first value
		if (!luau.isNumberLiteral(index) || Number(index.value.replace(/_/g, "")) !== 0) {
			expression = luau.call(luau.globals.select, [offset(index, 1), expression]);
		}
		// parentheses to trim off the rest of the values
		return luau.create(luau.SyntaxKind.ParenthesizedExpression, { expression });
	}

	if (ts.isDeleteExpression(skipUpwards(node).parent)) {
		prereqs.push(
			luau.create(luau.SyntaxKind.Assignment, {
				left: luau.create(luau.SyntaxKind.ComputedIndexExpression, {
					expression: convertToIndexableExpression(expression),
					index: addOneIfArrayType(state, receiverType, index),
				}),
				operator: "=",
				right: luau.nil(),
			}),
		);
		return luau.none();
	}

	const access = luau.create(luau.SyntaxKind.ComputedIndexExpression, {
		expression: convertToIndexableExpression(expression),
		index: addOneIfArrayType(state, receiverType, index),
	});
	tryMarkBuiltinMember(state, node, access);
	return access;
}

export function transformElementAccessExpression(
	state: TransformState,
	prereqs: Prereqs,
	node: ts.ElementAccessExpression,
) {
	const constantValue = getConstantValueLiteral(state, node);
	if (constantValue) {
		return constantValue;
	}

	return transformOptionalChain(state, prereqs, node);
}

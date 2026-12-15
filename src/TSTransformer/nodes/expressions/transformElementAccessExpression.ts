import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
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
import { isDefinitelyType, isLuaTupleType, isMixedStringType, isStringType } from "TSTransformer/util/types";
import { validateNotAnyType } from "TSTransformer/util/validateNotAny";
import ts from "typescript";

enum TupleReturnKind {
	Stored,
	Multiple,
	Pack,
	Preserve,
}

function getTupleReturnKind(state: TransformState, receiver: ts.Expression): TupleReturnKind {
	const call = skipDownwards(receiver);
	if (!ts.isCallExpression(call)) {
		return TupleReturnKind.Stored;
	}

	// assertions on the result do not change the callee's calling convention
	const checker = state.typeChecker;
	const isTuple = isLuaTupleType(state);
	const type = checker.getNonNullableType(checker.getTypeAtLocation(call));
	if (!isTuple(type)) {
		return TupleReturnKind.Stored;
	}

	const signature = checker.getResolvedSignature(call);
	assert(signature);
	const original = signature.target ?? signature;
	const result = checker.getNonOptionalType(original.getReturnType());
	if (isTuple(result)) {
		return TupleReturnKind.Multiple;
	}

	// a generic identity receives its arguments as stored values
	if (
		result.isTypeParameter() &&
		original.typeParameters?.includes(result) &&
		original.parameters.length > 0 &&
		original.parameters.every(param => checker.getTypeOfSymbol(param) === result)
	) {
		return TupleReturnKind.Stored;
	}

	if (!result.isTypeParameter() && !result.isUnion()) {
		return TupleReturnKind.Stored;
	}

	// only a tuple requiring at least two results distinguishes a stored table by arity
	const second = type.getProperty("1");
	return second && !(second.flags & ts.SymbolFlags.Optional) ? TupleReturnKind.Pack : TupleReturnKind.Preserve;
}

export function transformElementAccessExpressionInner(
	state: TransformState,
	prereqs: Prereqs,
	node: ts.ElementAccessExpression,
	expression: luau.Expression,
	argumentExpression: ts.Expression,
) {
	// a in a[b]
	validateNotAnyType(state, node.expression);
	// b in a[b]
	validateNotAnyType(state, node.argumentExpression);

	const receiverType = state.typeChecker.getNonOptionalType(state.getType(node.expression));
	const memberType = state.typeChecker.getNonOptionalType(state.getType(node));
	addIndexDiagnostics(state, node, memberType, receiverType);

	const indexPrereqs = new Prereqs();
	const index = transformExpression(state, indexPrereqs, argumentExpression);

	// optional chains already guard this access against nil
	const nonNullableType = state.typeChecker.getNonNullableType(receiverType);
	if (isDefinitelyType(nonNullableType, isStringType)) {
		return createStringIndexExpression(
			prereqs,
			expression,
			{ expression: index, prereqs: indexPrereqs.statements },
			state.getType(argumentExpression),
		);
	}

	if (isMixedStringType(nonNullableType)) {
		DiagnosticService.addDiagnostic(errors.noMixedStringIndex(node));
		return luau.none();
	}

	// source parentheses would truncate multiple returns before either capture or selection
	const inner = luau.isParenthesizedExpression(expression) ? expression.expression : expression;
	const kind = luau.isCall(inner) ? getTupleReturnKind(state, node.expression) : TupleReturnKind.Stored;
	const isTupleCall =
		kind === TupleReturnKind.Multiple || (kind === TupleReturnKind.Preserve && inner === expression);
	if (kind === TupleReturnKind.Pack) {
		expression = luau.call(state.TS(node, "packTuple"), [inner]);
	} else if (isTupleCall) {
		expression = inner;
	}

	// select(index, call()) evaluates the index before the call
	const indexRunsFirst = isTupleCall || isLateRead(expression);
	const capture = !effectsCommute(
		getEffects(expression),
		joinEffects(getEffects(indexPrereqs.statements), indexRunsFirst ? getEffects(index) : NO_EFFECTS),
	);
	if (capture) {
		// wrapReturnIfLuaTuple leaves the call unpacked for direct indexing
		if (isTupleCall || (kind !== TupleReturnKind.Pack && isLuaTupleType(state)(receiverType))) {
			expression = luau.array([expression]);
		}

		expression = prereqs.pushToVar(expression, "exp");
	}
	prereqs.pushList(indexPrereqs.statements);

	if (isTupleCall && !capture) {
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

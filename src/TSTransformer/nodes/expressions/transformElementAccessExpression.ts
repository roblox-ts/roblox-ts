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

// undefined means the signature alone cannot distinguish multiple returns from a stored table
function returnsMultipleValues(state: TransformState, receiver: ts.Expression): boolean | undefined {
	const call = skipDownwards(receiver);
	if (!ts.isCallExpression(call)) {
		return false;
	}

	// use the callee's return type before any assertions on the indexed expression
	const isTuple = isLuaTupleType(state);
	const type = state.typeChecker.getTypeAtLocation(call);
	if (!isTuple(state.typeChecker.getNonOptionalType(type))) {
		// a non-null assertion can narrow a nullable tuple without establishing how the call returns it
		return type.isUnion() && isTuple(state.typeChecker.getNonNullableType(type)) ? undefined : false;
	}

	const signature = state.typeChecker.getResolvedSignature(call);
	assert(signature);
	const original = signature.target ?? signature;
	const result = state.typeChecker.getNonOptionalType(original.getReturnType());
	if (isTuple(result)) {
		return true;
	}
	if (!result.isTypeParameter()) {
		return false;
	}

	// specialized callback and iterator signatures adopt the tuple return convention
	if (!original.typeParameters?.includes(result)) {
		const declaration = original.declaration;
		return (
			!!declaration &&
			(ts.isTypeAliasDeclaration(declaration.parent) || ts.isCallSignatureDeclaration(declaration))
		);
	}

	// a mixed signature can return either a stored T or a callback's multiple returns
	// preserve the original convention unless all inputs agree
	const inputs = original.parameters.map(parameter => state.typeChecker.getTypeOfSymbol(parameter));
	if (inputs.length === 0) {
		return undefined;
	}
	if (inputs.every(input => input === result)) {
		return false;
	}

	if (inputs.every(input => input.getCallSignatures().some(cb => cb.getReturnType() === result))) {
		return true;
	}
	return undefined;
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
	const multiple = luau.isCall(inner) && returnsMultipleValues(state, node.expression);
	const isTupleCall = multiple ?? inner === expression;
	if (isTupleCall) {
		expression = inner;
	}

	// select(index, call()) evaluates the index before the call
	const indexRunsFirst = isTupleCall || isLateRead(expression);
	const capture = !effectsCommute(
		getEffects(expression),
		joinEffects(getEffects(indexPrereqs.statements), indexRunsFirst ? getEffects(index) : NO_EFFECTS),
	);
	if (capture) {
		// preserve the original capture for ambiguous calls, including a parenthesized first return
		if (isTupleCall || (multiple === undefined && isLuaTupleType(state)(receiverType))) {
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

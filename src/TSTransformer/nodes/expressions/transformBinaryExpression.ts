import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformArrayAssignmentPattern } from "TSTransformer/nodes/binding/transformArrayAssignmentPattern";
import { transformObjectAssignmentPattern } from "TSTransformer/nodes/binding/transformObjectAssignmentPattern";
import { transformOptimizedArrayAssignmentPattern } from "TSTransformer/nodes/binding/transformOptimizedArrayAssignmentPattern";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { transformInitializer } from "TSTransformer/nodes/transformInitializer";
import { transformLogical } from "TSTransformer/nodes/transformLogical";
import { transformLogicalOrCoalescingAssignmentExpression } from "TSTransformer/nodes/transformLogicalOrCoalescingAssignmentExpression";
import { transformWritableAssignment, transformWritableExpression } from "TSTransformer/nodes/transformWritable";
import { arrayLikeExpressionContainsSpread } from "TSTransformer/util/arrayLikeExpressionContainsSpread";
import {
	createAssignmentExpression,
	createCompoundAssignmentExpression,
	getSimpleAssignmentOperator,
} from "TSTransformer/util/assignment";
import { objectAccessor } from "TSTransformer/util/binding/objectAccessor";
import { createBitwiseFromOperator, isBitwiseOperator } from "TSTransformer/util/bitwise";
import { convertToIndexableExpression } from "TSTransformer/util/convertToIndexableExpression";
import { createBinaryFromOperator } from "TSTransformer/util/createBinaryFromOperator";
import { ensureTransformOrder } from "TSTransformer/util/ensureTransformOrder";
import { getAssignableValue } from "TSTransformer/util/getAssignableValue";
import { getMultiReturnCall } from "TSTransformer/util/getTupleCallKind";
import { isUsedAsStatement } from "TSTransformer/util/isUsedAsStatement";
import { skipDownwards } from "TSTransformer/util/traversal";
import { isDefinitelyType, isNumberType, isPossiblyType, isRobloxType, isStringType } from "TSTransformer/util/types";
import { validateNotAnyType } from "TSTransformer/util/validateNotAny";
import ts from "typescript";

function tryTransformOptimizedObjectAssignmentPattern(
	state: TransformState,
	prereqs: Prereqs,
	assignmentPattern: ts.ObjectLiteralExpression,
	rhs: luau.Expression,
) {
	if (assignmentPattern.properties.length !== 1) {
		return false;
	}

	const property = assignmentPattern.properties[0];
	if (
		!(ts.isShorthandPropertyAssignment(property) || ts.isPropertyAssignment(property)) ||
		!ts.isIdentifier(property.name)
	) {
		return false;
	}

	let target = ts.isShorthandPropertyAssignment(property) ? property.name : property.initializer;
	let initializer = ts.isShorthandPropertyAssignment(property) ? property.objectAssignmentInitializer : undefined;
	if (ts.isBinaryExpression(target)) {
		initializer = skipDownwards(target.right);
		target = skipDownwards(target.left);
	}

	// property and indexed targets can evaluate before an inline receiver
	if (!ts.isIdentifier(target)) {
		return false;
	}

	const { value } = objectAccessor(
		state,
		prereqs,
		convertToIndexableExpression(rhs),
		state.typeChecker.getTypeOfAssignmentPattern(assignmentPattern),
		property.name,
	);
	const writable = transformWritableExpression(state, prereqs, target, initializer !== undefined);
	prereqs.push(luau.create(luau.SyntaxKind.Assignment, { left: writable, operator: "=", right: value }));
	if (initializer) {
		prereqs.push(transformInitializer(state, writable, initializer));
	}

	return true;
}

export function transformBinaryExpression(state: TransformState, prereqs: Prereqs, node: ts.BinaryExpression) {
	const operatorKind = node.operatorToken.kind;

	validateNotAnyType(state, node.left);
	validateNotAnyType(state, node.right);

	// banned
	if (operatorKind === ts.SyntaxKind.EqualsEqualsToken) {
		DiagnosticService.addDiagnostic(errors.noEqualsEquals(node));
		return luau.none();
	} else if (operatorKind === ts.SyntaxKind.ExclamationEqualsToken) {
		DiagnosticService.addDiagnostic(errors.noExclamationEquals(node));
		return luau.none();
	}

	// logical
	if (
		operatorKind === ts.SyntaxKind.AmpersandAmpersandToken ||
		operatorKind === ts.SyntaxKind.BarBarToken ||
		operatorKind === ts.SyntaxKind.QuestionQuestionToken
	) {
		return transformLogical(state, prereqs, node);
	}

	if (ts.isLogicalOrCoalescingAssignmentExpression(node)) {
		return transformLogicalOrCoalescingAssignmentExpression(state, prereqs, node);
	}

	if (ts.isAssignmentOperator(operatorKind)) {
		// in destructuring, rhs must be executed first
		if (ts.isArrayLiteralExpression(node.left)) {
			const rightExp = transformExpression(state, prereqs, node.right);

			// optimize empty array destructure
			if (node.left.elements.length === 0) {
				if (isUsedAsStatement(node) && luau.isArray(rightExp) && luau.list.isEmpty(rightExp.members)) {
					return luau.none();
				}
				return rightExp;
			}

			const tupleCall = getMultiReturnCall(state, node.right, rightExp);
			if (tupleCall && !arrayLikeExpressionContainsSpread(node.left)) {
				transformOptimizedArrayAssignmentPattern(state, prereqs, node.left, tupleCall);
				if (!isUsedAsStatement(node)) {
					DiagnosticService.addDiagnostic(errors.noLuaTupleDestructureAssignmentExpression(node));
				}
				return luau.none();
			}

			if (
				luau.isArray(rightExp) &&
				!luau.list.isEmpty(rightExp.members) &&
				isUsedAsStatement(node) &&
				!arrayLikeExpressionContainsSpread(node.left)
			) {
				transformOptimizedArrayAssignmentPattern(state, prereqs, node.left, rightExp.members);
				return luau.none();
			}

			const parentId = prereqs.pushToVar(rightExp, "binding");
			transformArrayAssignmentPattern(state, prereqs, node.left, parentId);
			return parentId;
		} else if (ts.isObjectLiteralExpression(node.left)) {
			const rightExp = transformExpression(state, prereqs, node.right);

			// optimize empty object destructure
			if (node.left.properties.length === 0) {
				if (isUsedAsStatement(node) && luau.isMap(rightExp) && luau.list.isEmpty(rightExp.fields)) {
					return luau.none();
				}
				return rightExp;
			}

			// a used assignment expression must still return the original receiver
			if (
				isUsedAsStatement(node) &&
				tryTransformOptimizedObjectAssignmentPattern(state, prereqs, node.left, rightExp)
			) {
				return luau.none();
			}

			const parentId = prereqs.pushToVar(rightExp, "binding");
			transformObjectAssignmentPattern(state, prereqs, node.left, parentId);
			return parentId;
		}

		const writableType = state.getType(node.left);
		const valueType = state.getType(node.right);
		const operator = getSimpleAssignmentOperator(writableType, operatorKind as ts.AssignmentOperator, valueType);
		const { writable, readable, value } = transformWritableAssignment(
			state,
			prereqs,
			node.left,
			node.right,
			true,
			operator !== "=",
		);
		if (operator !== undefined) {
			return createAssignmentExpression(
				prereqs,
				writable,
				operator,
				getAssignableValue(operator, value, valueType),
				readable,
			);
		} else {
			return createCompoundAssignmentExpression(
				prereqs,
				writable,
				writableType,
				readable,
				operatorKind,
				value,
				valueType,
			);
		}
	}

	if (isBitwiseOperator(operatorKind)) {
		return createBitwiseFromOperator(state, prereqs, operatorKind, node);
	}

	const [left, right] = ensureTransformOrder(state, prereqs, [node.left, node.right]);

	if (operatorKind === ts.SyntaxKind.InKeyword) {
		return luau.binary(
			luau.create(luau.SyntaxKind.ComputedIndexExpression, {
				expression: convertToIndexableExpression(right),
				index: left,
			}),
			"~=",
			luau.nil(),
		);
	} else if (operatorKind === ts.SyntaxKind.InstanceOfKeyword) {
		if (isPossiblyType(state.getType(node.right), isRobloxType(state))) {
			DiagnosticService.addDiagnostic(errors.noRobloxSymbolInstanceof(node.right));
		}
		return luau.call(state.TS(node, "instanceof"), [left, right]);
	}

	const leftType = state.getType(node.left);
	const rightType = state.getType(node.right);

	if (
		operatorKind === ts.SyntaxKind.LessThanToken ||
		operatorKind === ts.SyntaxKind.LessThanEqualsToken ||
		operatorKind === ts.SyntaxKind.GreaterThanToken ||
		operatorKind === ts.SyntaxKind.GreaterThanEqualsToken
	) {
		if (
			(!isDefinitelyType(leftType, isStringType) && !isDefinitelyType(leftType, isNumberType)) ||
			(!isDefinitelyType(rightType, isStringType) && !isDefinitelyType(leftType, isNumberType))
		) {
			DiagnosticService.addDiagnostic(errors.noNonNumberStringRelationOperator(node));
		}
	}

	return createBinaryFromOperator(prereqs, left, leftType, operatorKind, right, rightType);
}

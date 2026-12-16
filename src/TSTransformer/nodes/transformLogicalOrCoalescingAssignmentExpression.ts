import luau from "@roblox-ts/luau-ast";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { TransformState } from "TSTransformer/classes/TransformState";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { captureWritableAssignmentTarget, transformWritableExpression } from "TSTransformer/nodes/transformWritable";
import { createAssignmentExpression } from "TSTransformer/util/assignment";
import { createTruthinessChecks } from "TSTransformer/util/createTruthinessChecks";
import { getEffects, getIntrinsicEffects, joinEffects } from "TSTransformer/util/evaluation/effects";
import { getBinding, isConstantReference } from "TSTransformer/util/evaluation/facts";
import { skipDownwards } from "TSTransformer/util/traversal";
import ts from "typescript";

function canRebind(expression: luau.Expression) {
	// loop variables can use temporary identifiers, but only compiler-owned temporaries have numeric bindings
	return (
		luau.isAnyIdentifier(expression) &&
		!isConstantReference(expression) &&
		typeof getBinding(expression) !== "number"
	);
}

export function transformLogicalOrCoalescingAssignmentExpression(
	state: TransformState,
	prereqs: Prereqs,
	node: ts.AssignmentExpression<ts.Token<ts.LogicalOrCoalescingAssignmentOperator>>,
	usedAsStatement = false,
): luau.WritableExpression {
	let writable = transformWritableExpression(state, prereqs, skipDownwards(node.left), true);
	const branch = new Prereqs();
	const value = transformExpression(state, branch, node.right);

	// complex targets are already saved, so only mutable names need an RHS scan
	if (
		!luau.isAnyIdentifier(writable) &&
		(canRebind(writable.expression) || (luau.isComputedIndexExpression(writable) && canRebind(writable.index)))
	) {
		// the initial lookup can invoke __index before any RHS work
		writable = captureWritableAssignmentTarget(
			prereqs,
			writable,
			joinEffects(getIntrinsicEffects(writable), getEffects(branch.statements)),
			getEffects(value),
		);
	}

	// return the selected value without reading a member again after __newindex
	const result = usedAsStatement ? writable : prereqs.pushToVarIfNonId(writable, "value");
	const operator = node.operatorToken.kind;
	let condition: luau.Expression;
	if (operator === ts.SyntaxKind.QuestionQuestionEqualsToken) {
		condition = luau.binary(result, "==", luau.nil());
	} else {
		condition = createTruthinessChecks(state, prereqs, result, node.left);
		if (operator === ts.SyntaxKind.BarBarEqualsToken) {
			condition = luau.unary("not", condition);
		}
	}

	createAssignmentExpression(branch, result, "=", value);
	if (result !== writable) {
		createAssignmentExpression(branch, writable, "=", result);
	}

	prereqs.push(
		luau.create(luau.SyntaxKind.IfStatement, {
			condition,
			statements: branch.statements,
			elseBody: luau.list.make(),
		}),
	);

	return result;
}

export function transformLogicalOrCoalescingAssignmentExpressionStatement(
	state: TransformState,
	node: ts.AssignmentExpression<ts.Token<ts.LogicalOrCoalescingAssignmentOperator>>,
): luau.List<luau.Statement> {
	const prereqs = new Prereqs();
	transformLogicalOrCoalescingAssignmentExpression(state, prereqs, node, true);
	return prereqs.statements;
}

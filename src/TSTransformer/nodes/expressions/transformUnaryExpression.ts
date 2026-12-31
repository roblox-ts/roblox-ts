import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { transformWritableExpression } from "TSTransformer/nodes/transformWritable";
import { createTruthinessChecks } from "TSTransformer/util/createTruthinessChecks";
import { isDefinitelyType, isNumberType } from "TSTransformer/util/types";
import { validateNotAnyType } from "TSTransformer/util/validateNotAny";
import ts from "typescript";

const UPDATE_OPERATORS = {
	[ts.SyntaxKind.PlusPlusToken]: "+=",
	[ts.SyntaxKind.MinusMinusToken]: "-=",
} satisfies Record<ts.PostfixUnaryOperator, luau.AssignmentOperator>;

function isNumberUnaryOperand(state: TransformState, node: ts.Expression) {
	const type = state.getType(node);
	if (isDefinitelyType(type, isNumberType)) {
		return true;
	}

	const expression = ts.skipParentheses(node);
	if (!type.isTypeParameter() || !ts.isIdentifier(expression) || expression.flowNode === undefined) {
		return false;
	}

	// unary operands have no contextual type, so TypeScript leaves generic operands un-narrowed here
	// check a fresh identifier with the original binding flags and flow in a number constraint position
	const identifier = Object.assign(ts.factory.createIdentifier(expression.text), {
		flags: expression.flags,
		flowNode: expression.flowNode,
	});
	const typeNode = ts.factory.createKeywordTypeNode(ts.SyntaxKind.NumberKeyword);
	const satisfies = ts.factory.createSatisfiesExpression(identifier, typeNode);
	ts.setParent(identifier, satisfies);
	ts.setParent(typeNode, satisfies);
	ts.setParent(satisfies, node.parent);

	return isDefinitelyType(state.typeChecker.getTypeAtLocation(identifier), isNumberType);
}

export function transformPostfixUnaryExpression(
	state: TransformState,
	prereqs: Prereqs,
	node: ts.PostfixUnaryExpression,
) {
	validateNotAnyType(state, node.operand);

	const writable = transformWritableExpression(state, prereqs, node.operand, true);
	const origValue = luau.tempId("original");
	const operator = UPDATE_OPERATORS[node.operator];
	assert(operator, "Unexpected postfix unary operator");

	prereqs.push(
		luau.create(luau.SyntaxKind.VariableDeclaration, {
			left: origValue,
			right: writable,
		}),
	);

	prereqs.push(
		luau.create(luau.SyntaxKind.Assignment, {
			left: writable,
			operator,
			right: luau.number(1),
		}),
	);

	return origValue;
}

export function transformPrefixUnaryExpression(
	state: TransformState,
	prereqs: Prereqs,
	node: ts.PrefixUnaryExpression,
) {
	validateNotAnyType(state, node.operand);

	if (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken) {
		const writable = transformWritableExpression(state, prereqs, node.operand, true);
		const operator = UPDATE_OPERATORS[node.operator];
		prereqs.push(
			luau.create(luau.SyntaxKind.Assignment, {
				left: writable,
				operator,
				right: luau.number(1),
			}),
		);
		return writable;
	} else if (node.operator === ts.SyntaxKind.PlusToken) {
		DiagnosticService.addDiagnostic(errors.noUnaryPlus(node));
		return transformExpression(state, prereqs, node.operand);
	} else if (node.operator === ts.SyntaxKind.MinusToken) {
		if (!isNumberUnaryOperand(state, node.operand)) {
			DiagnosticService.addDiagnostic(errors.noNonNumberUnaryMinus(node));
		}
		return luau.unary("-", transformExpression(state, prereqs, node.operand));
	} else if (node.operator === ts.SyntaxKind.ExclamationToken) {
		const checks = createTruthinessChecks(
			state,
			prereqs,
			transformExpression(state, prereqs, node.operand),
			node.operand,
		);
		return luau.unary("not", checks);
	}

	const operator: ts.SyntaxKind.TildeToken = node.operator;
	assert(operator === ts.SyntaxKind.TildeToken, "Unexpected prefix unary operator");
	if (!isNumberUnaryOperand(state, node.operand)) {
		DiagnosticService.addDiagnostic(errors.noNonNumberBitwiseNot(node));
	}
	return luau.call(luau.property(luau.globals.bit32, "bnot"), [transformExpression(state, prereqs, node.operand)]);
}

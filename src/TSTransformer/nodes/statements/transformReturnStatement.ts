import luau from "@roblox-ts/luau-ast";
import { assert } from "Shared/util/assert";
import { SYMBOL_NAMES, TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { ensureTransformOrder } from "TSTransformer/util/ensureTransformOrder";
import { isReturnBlockedByTryStatement } from "TSTransformer/util/isBlockedByTryStatement";
import { skipDownwards } from "TSTransformer/util/traversal";
import { getFirstDefinedSymbol, isLuaTupleType, isPossiblyType, isUndefinedType } from "TSTransformer/util/types";
import { getDeclarationSignature, validateTupleAssignment } from "TSTransformer/util/validateLuaTuple";
import ts from "typescript";

function isTupleMacro(state: TransformState, expression: ts.CallExpression) {
	const symbol = getFirstDefinedSymbol(state, state.getType(expression.expression));
	return symbol === state.services.macroManager.getSymbolOrThrow(SYMBOL_NAMES.$tuple);
}

function createReturn(state: TransformState, node: ts.Node, expression: luau.Expression | luau.List<luau.Expression>) {
	if (isReturnBlockedByTryStatement(node)) {
		// preserve the exact count through the private try payload, including trailing nils
		state.markTryUses("usesReturn");
		const values = luau.list.isList(expression) ? luau.list.toArray(expression) : [expression];
		expression = luau.list.make<luau.Expression>(
			state.TS(node, "TRY_RETURN"),
			luau.call(luau.globals.table.pack, values),
		);
	}
	return luau.create(luau.SyntaxKind.ReturnStatement, { expression });
}

export function transformReturnStatementInner(
	state: TransformState,
	returnExp: ts.Expression,
	returnNode: ts.Node = returnExp,
): luau.List<luau.Statement> {
	const result = luau.list.make<luau.Statement>();
	const prereqs = new Prereqs();

	const inner = skipDownwards(returnExp);
	let value: luau.Expression;
	if (ts.isCallExpression(inner) && isTupleMacro(state, inner)) {
		const args = ensureTransformOrder(state, prereqs, inner.arguments);
		const last = args.length - 1;
		const arg = args[last];
		// the last argument must still supply one nil when a call returns nothing
		if (
			arg &&
			luau.isCall(arg) &&
			!ts.isSpreadElement(inner.arguments[last]) &&
			isPossiblyType(state.getType(inner.arguments[last]), isUndefinedType)
		) {
			args[last] = luau.create(luau.SyntaxKind.ParenthesizedExpression, { expression: arg });
		}
		value = luau.array(args);
	} else {
		value = transformExpression(state, prereqs, inner);
	}

	const fn = ts.getContainingFunction(returnExp);
	assert(fn);
	const returnType = getDeclarationSignature(state, fn).getReturnType();
	validateTupleAssignment(state, inner, state.getType(returnExp), returnType);

	let expression: luau.Expression | luau.List<luau.Expression> = value;
	if (isLuaTupleType(state)(returnType)) {
		expression = luau.isArray(value) ? value.members : luau.call(luau.globals.unpack, [value]);
	}

	luau.list.pushList(result, prereqs.statements);
	luau.list.push(result, createReturn(state, returnNode, expression));
	return result;
}

export function transformReturnStatement(state: TransformState, node: ts.ReturnStatement) {
	if (!node.expression) {
		return luau.list.make(createReturn(state, node, luau.nil()));
	}
	return transformReturnStatementInner(state, node.expression, node);
}

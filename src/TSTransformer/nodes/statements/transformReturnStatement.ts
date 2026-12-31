import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { assert } from "Shared/util/assert";
import { SYMBOL_NAMES, TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { ensureTransformOrder } from "TSTransformer/util/ensureTransformOrder";
import { isReturnBlockedByTryStatement } from "TSTransformer/util/isBlockedByTryStatement";
import { skipDownwards } from "TSTransformer/util/traversal";
import { getFirstDefinedSymbol, isLuaTupleType, isPossiblyType, isUndefinedType } from "TSTransformer/util/types";
import {
	getDeclarationSignature,
	getFunctionReturnType,
	isPromiseType,
	validateTupleAssignment,
} from "TSTransformer/util/validateLuaTuple";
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
	const type = state.getType(returnExp);
	const async = ts.isAsyncFunction(fn);
	// the async wrapper adopts returned promises, so compare their signatures before unwrapping
	const adopted = async && isPromiseType(state, type);
	const returnType = adopted ? getDeclarationSignature(state, fn).getReturnType() : getFunctionReturnType(state, fn);
	validateTupleAssignment(state, inner, type, returnType);

	let expression: luau.Expression | luau.List<luau.Expression> = value;
	const tuple = isLuaTupleType(state);
	if (tuple(returnType)) {
		if (!async || tuple(type)) {
			expression = luau.isArray(value) ? value.members : luau.call(luau.globals.unpack, [value]);
		} else if (type.isUnion() && type.types.some(tuple)) {
			DiagnosticService.addDiagnostic(errors.noMixedLuaTupleReturn(returnExp));
		}
	} else if (async && !adopted && luau.isCall(value)) {
		// a scalar call can return extra values that the async wrapper would forward
		expression = luau.create(luau.SyntaxKind.ParenthesizedExpression, { expression: value });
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

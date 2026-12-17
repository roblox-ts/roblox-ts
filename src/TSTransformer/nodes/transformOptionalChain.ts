import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import {
	transformCallExpressionInner,
	transformElementCallAccess,
	transformElementCallExpressionInner,
	transformPropertyCallExpressionInner,
} from "TSTransformer/nodes/expressions/transformCallExpression";
import { transformElementAccessExpressionInner } from "TSTransformer/nodes/expressions/transformElementAccessExpression";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { transformPropertyAccessExpressionInner } from "TSTransformer/nodes/expressions/transformPropertyAccessExpression";
import { convertToIndexableExpression } from "TSTransformer/util/convertToIndexableExpression";
import { transformArguments } from "TSTransformer/util/ensureTransformOrder";
import { canDiscard, getEffects } from "TSTransformer/util/evaluation/effects";
import { isMethod } from "TSTransformer/util/isMethod";
import { isUsedAsStatement } from "TSTransformer/util/isUsedAsStatement";
import { validateTupleCallbackFields } from "TSTransformer/util/returnsLuaTuple";
import { skipDownwards } from "TSTransformer/util/traversal";
import { getFirstDefinedSymbol } from "TSTransformer/util/types";
import { wrapExpressionStatement } from "TSTransformer/util/wrapExpressionStatement";
import { wrapReturnIfLuaTuple } from "TSTransformer/util/wrapReturnIfLuaTuple";
import ts from "typescript";

type ChainItem =
	| { node: ts.AccessExpression | ts.CallExpression; callee?: undefined }
	| { node: ts.CallExpression; callee: ts.AccessExpression };

function flattenOptionalChain(expression: ts.Expression) {
	const chain = new Array<ChainItem>();
	while (ts.isAccessExpression(expression) || ts.isCallExpression(expression) || ts.isNonNullChain(expression)) {
		if (ts.isNonNullChain(expression)) {
			expression = expression.expression;
		} else if (ts.isCallExpression(expression)) {
			const callee = skipDownwards(expression.expression);
			// keep a member call together so it retains its receiver
			if (ts.isAccessExpression(callee)) {
				chain.push({ node: expression, callee });
				expression = callee.expression;
			} else {
				chain.push({ node: expression });
				expression = callee;
			}
		} else {
			chain.push({ node: expression });
			expression = expression.expression;
		}
	}
	return { chain, expression };
}

function transformChainItem(
	state: TransformState,
	prereqs: Prereqs,
	base: luau.Expression,
	{ node, callee }: ChainItem,
) {
	if (callee) {
		return ts.isPropertyAccessExpression(callee)
			? transformPropertyCallExpressionInner(state, prereqs, node, callee, base)
			: transformElementCallExpressionInner(state, prereqs, node, callee, base);
	}
	if (ts.isCallExpression(node)) {
		return transformCallExpressionInner(state, prereqs, node, base);
	}
	return ts.isPropertyAccessExpression(node)
		? transformPropertyAccessExpressionInner(state, prereqs, node, base)
		: transformElementAccessExpressionInner(state, prereqs, node, base);
}

function createOrSetTempId(
	prereqs: Prereqs,
	tempId: luau.TemporaryIdentifier | undefined,
	expression: luau.Expression,
	node: ts.Node,
) {
	if (tempId === undefined) {
		tempId = prereqs.pushToVar(
			expression,
			node.parent && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)
				? node.parent.name.text
				: "result",
		);
	} else {
		if (tempId !== expression) {
			prereqs.push(
				luau.create(luau.SyntaxKind.Assignment, {
					left: tempId,
					operator: "=",
					right: expression,
				}),
			);
		}
	}
	return tempId;
}

function createNilCheck(tempId: luau.TemporaryIdentifier, statements: luau.List<luau.Statement>) {
	return luau.create(luau.SyntaxKind.IfStatement, {
		condition: luau.binary(tempId, "~=", luau.nil()),
		statements,
		elseBody: luau.list.make(),
	});
}

function transformOptionalChainInner(
	state: TransformState,
	prereqs: Prereqs,
	chain: Array<ChainItem>,
	baseExpression: luau.Expression,
	tempId: luau.TemporaryIdentifier | undefined = undefined,
	index = chain.length - 1,
): luau.Expression {
	if (index < 0) {
		return baseExpression;
	}

	const item = chain[index];
	const { node, callee } = item;
	if (ts.isCallExpression(node)) {
		validateTupleCallbackFields(state, node);
	}

	const optional = (callee ?? node).questionDotToken;
	const optionalCall = callee && node.questionDotToken;
	if (optional || optionalCall) {
		// computed key prerequisites belong after the receiver check and before the call check
		const receiverPrereqs = new Prereqs();
		let isMethodCall = false;
		let isSuperCall = false;
		let selfParam: luau.TemporaryIdentifier | undefined;

		if (callee) {
			isMethodCall = isMethod(state, callee);
			isSuperCall = ts.isSuperProperty(callee);

			if (optionalCall && isMethodCall && !isSuperCall) {
				selfParam = prereqs.pushToVar(baseExpression, "self");
				baseExpression = selfParam;
			}

			if (optional) {
				tempId = createOrSetTempId(prereqs, tempId, baseExpression, chain[0].node);
				baseExpression = tempId;
			}

			if (optionalCall) {
				if (ts.isPropertyAccessExpression(callee)) {
					baseExpression = luau.property(convertToIndexableExpression(baseExpression), callee.name.text);
				} else {
					const { base, key } = transformElementCallAccess(state, receiverPrereqs, callee, baseExpression);
					baseExpression = luau.create(luau.SyntaxKind.ComputedIndexExpression, {
						expression: convertToIndexableExpression(base),
						index: key,
					});
				}
			}
		}

		tempId = createOrSetTempId(receiverPrereqs, tempId, baseExpression, chain[0].node);

		const branchPrereqs = new Prereqs();
		let newExpression: luau.Expression | undefined;
		if (optionalCall) {
			const expType = state.typeChecker.getNonOptionalType(state.getType(node.expression));
			const symbol = getFirstDefinedSymbol(state, expType);
			const macro = symbol && state.services.macroManager.getPropertyCallMacro(symbol);
			if (macro) {
				DiagnosticService.addDiagnostic(errors.noOptionalMacroCall(node));
			} else {
				const { args } = transformArguments(state, branchPrereqs, node.arguments);
				if (isMethodCall) {
					if (isSuperCall) {
						args.unshift(luau.globals.self);
					} else {
						args.unshift(selfParam!);
					}
				}
				newExpression = wrapReturnIfLuaTuple(state, node, luau.call(tempId, args));
			}
		} else {
			newExpression = transformChainItem(state, branchPrereqs, tempId, item);
		}
		const newValue = newExpression
			? transformOptionalChainInner(state, branchPrereqs, chain, newExpression, tempId, index - 1)
			: luau.none();
		const isUsed = !luau.isNone(newValue) && !isUsedAsStatement(node);

		if (tempId !== newValue && isUsed) {
			branchPrereqs.push(
				luau.create(luau.SyntaxKind.Assignment, {
					left: tempId,
					operator: "=",
					right: newValue,
				}),
			);
		} else if (!canDiscard(getEffects(newValue))) {
			// a macro can leave effects inside a non-call expression
			branchPrereqs.pushList(wrapExpressionStatement(newValue));
		}

		receiverPrereqs.push(createNilCheck(tempId, branchPrereqs.statements));

		if (optional && optionalCall) {
			prereqs.push(createNilCheck(tempId, receiverPrereqs.statements));
		} else {
			prereqs.pushList(receiverPrereqs.statements);
		}

		return isUsed ? tempId : luau.none();
	} else {
		return transformOptionalChainInner(
			state,
			prereqs,
			chain,
			transformChainItem(state, prereqs, baseExpression, item),
			tempId,
			index - 1,
		);
	}
}

export function transformOptionalChain(
	state: TransformState,
	prereqs: Prereqs,
	node: ts.PropertyAccessExpression | ts.ElementAccessExpression | ts.CallExpression,
): luau.Expression {
	const { chain, expression } = flattenOptionalChain(node);
	return transformOptionalChainInner(state, prereqs, chain, transformExpression(state, prereqs, expression));
}

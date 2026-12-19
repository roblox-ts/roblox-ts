import luau from "@roblox-ts/luau-ast";
import { DiagnosticFactory, errors } from "Shared/diagnostics";
import { assert } from "Shared/util/assert";
import { getOrSetDefault } from "Shared/util/getOrSetDefault";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformArrayLiteralExpression } from "TSTransformer/nodes/expressions/transformArrayLiteralExpression";
import { transformAwaitExpression } from "TSTransformer/nodes/expressions/transformAwaitExpression";
import { transformBinaryExpression } from "TSTransformer/nodes/expressions/transformBinaryExpression";
import { transformFalseKeyword, transformTrueKeyword } from "TSTransformer/nodes/expressions/transformBooleanLiteral";
import { transformCallExpression } from "TSTransformer/nodes/expressions/transformCallExpression";
import { transformClassExpression } from "TSTransformer/nodes/expressions/transformClassExpression";
import { transformConditionalExpression } from "TSTransformer/nodes/expressions/transformConditionalExpression";
import { transformDeleteExpression } from "TSTransformer/nodes/expressions/transformDeleteExpression";
import { transformElementAccessExpression } from "TSTransformer/nodes/expressions/transformElementAccessExpression";
import { transformFunctionExpression } from "TSTransformer/nodes/expressions/transformFunctionExpression";
import { transformIdentifier } from "TSTransformer/nodes/expressions/transformIdentifier";
import { transformJsxExpression } from "TSTransformer/nodes/expressions/transformJsxExpression";
import { transformNewExpression } from "TSTransformer/nodes/expressions/transformNewExpression";
import { transformNoSubstitutionTemplateLiteral } from "TSTransformer/nodes/expressions/transformNoSubstitutionTemplateLiteral";
import { transformNumericLiteral } from "TSTransformer/nodes/expressions/transformNumericLiteral";
import { transformObjectLiteralExpression } from "TSTransformer/nodes/expressions/transformObjectLiteralExpression";
import { transformOmittedExpression } from "TSTransformer/nodes/expressions/transformOmittedExpression";
import { transformParenthesizedExpression } from "TSTransformer/nodes/expressions/transformParenthesizedExpression";
import { transformPropertyAccessExpression } from "TSTransformer/nodes/expressions/transformPropertyAccessExpression";
import { transformSpreadElement } from "TSTransformer/nodes/expressions/transformSpreadElement";
import { transformStringLiteral } from "TSTransformer/nodes/expressions/transformStringLiteral";
import { transformSuperKeyword } from "TSTransformer/nodes/expressions/transformSuperKeyword";
import { transformTaggedTemplateExpression } from "TSTransformer/nodes/expressions/transformTaggedTemplateExpression";
import { transformTemplateExpression } from "TSTransformer/nodes/expressions/transformTemplateExpression";
import { transformThisExpression } from "TSTransformer/nodes/expressions/transformThisExpression";
import { transformTypeExpression } from "TSTransformer/nodes/expressions/transformTypeExpression";
import {
	transformPostfixUnaryExpression,
	transformPrefixUnaryExpression,
} from "TSTransformer/nodes/expressions/transformUnaryExpression";
import { transformVoidExpression } from "TSTransformer/nodes/expressions/transformVoidExpression";
import { transformYieldExpression } from "TSTransformer/nodes/expressions/transformYieldExpression";
import { transformJsx } from "TSTransformer/nodes/jsx/transformJsx";
import { markPrimitiveValue } from "TSTransformer/util/evaluation/facts";
import { getKindName } from "TSTransformer/util/getKindName";
import { isBooleanType, isDefinitelyType, isNumberType, isStringType, isUndefinedType } from "TSTransformer/util/types";
import { validateMethodExpression } from "TSTransformer/util/validateMethodAssignment";
import { withoutPrereqs } from "TSTransformer/util/withoutPrereqs";
import ts from "typescript";

const NO_EMIT = () => luau.none();

const DIAGNOSTIC = (factory: DiagnosticFactory) => (state: TransformState, prereqs: Prereqs, node: ts.Expression) => {
	DiagnosticService.addDiagnostic(factory(node));
	return NO_EMIT();
};

type Validate<T> = {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- typecheck only works with `any`
	[k in keyof T]: T[k] extends [infer Kind, infer C extends (...args: any) => unknown]
		? "kind" extends keyof Parameters<C>[2]
			? Kind extends Parameters<C>[2]["kind"]
				? T[k]
				: never
			: T[k]
		: never;
};

function createTransformerMap<
	T extends Array<
		[
			ts.SyntaxKind,
			{ bivariant(state: TransformState, prereqs: Prereqs, exp: ts.Expression): luau.Expression }["bivariant"],
		]
	>,
>(
	values: Validate<[...T]>,
): Map<ts.SyntaxKind, (state: TransformState, prereqs: Prereqs, exp: ts.Expression) => luau.Expression> {
	return new Map(values);
}

const TRANSFORMER_BY_KIND = createTransformerMap([
	// banned expressions
	[ts.SyntaxKind.BigIntLiteral, DIAGNOSTIC(errors.noBigInt)],
	[ts.SyntaxKind.NullKeyword, DIAGNOSTIC(errors.noNullLiteral)],
	[ts.SyntaxKind.PrivateIdentifier, DIAGNOSTIC(errors.noPrivateIdentifier)],
	[ts.SyntaxKind.RegularExpressionLiteral, DIAGNOSTIC(errors.noRegex)],
	[ts.SyntaxKind.TypeOfExpression, DIAGNOSTIC(errors.noTypeOfExpression)],

	// skip transforms
	[ts.SyntaxKind.ImportKeyword, NO_EMIT],

	// regular transforms
	[ts.SyntaxKind.ArrayLiteralExpression, transformArrayLiteralExpression],
	[ts.SyntaxKind.ArrowFunction, withoutPrereqs(transformFunctionExpression)],
	[ts.SyntaxKind.AsExpression, transformTypeExpression],
	[ts.SyntaxKind.AwaitExpression, transformAwaitExpression],
	[ts.SyntaxKind.BinaryExpression, transformBinaryExpression],
	[ts.SyntaxKind.CallExpression, transformCallExpression],
	[ts.SyntaxKind.ClassExpression, transformClassExpression],
	[ts.SyntaxKind.ConditionalExpression, transformConditionalExpression],
	[ts.SyntaxKind.DeleteExpression, transformDeleteExpression],
	[ts.SyntaxKind.ElementAccessExpression, transformElementAccessExpression],
	[ts.SyntaxKind.ExpressionWithTypeArguments, transformTypeExpression],
	[ts.SyntaxKind.FalseKeyword, transformFalseKeyword],
	[ts.SyntaxKind.FunctionExpression, withoutPrereqs(transformFunctionExpression)],
	[ts.SyntaxKind.Identifier, withoutPrereqs(transformIdentifier)],
	[ts.SyntaxKind.JsxElement, transformJsx],
	[ts.SyntaxKind.JsxExpression, transformJsxExpression],
	[ts.SyntaxKind.JsxFragment, transformJsx],
	[ts.SyntaxKind.JsxSelfClosingElement, transformJsx],
	[ts.SyntaxKind.NewExpression, transformNewExpression],
	[ts.SyntaxKind.NonNullExpression, transformTypeExpression],
	[ts.SyntaxKind.NoSubstitutionTemplateLiteral, withoutPrereqs(transformNoSubstitutionTemplateLiteral)],
	[ts.SyntaxKind.NumericLiteral, withoutPrereqs(transformNumericLiteral)],
	[ts.SyntaxKind.ObjectLiteralExpression, transformObjectLiteralExpression],
	[ts.SyntaxKind.OmittedExpression, transformOmittedExpression],
	[ts.SyntaxKind.ParenthesizedExpression, transformParenthesizedExpression],
	[ts.SyntaxKind.PostfixUnaryExpression, transformPostfixUnaryExpression],
	[ts.SyntaxKind.PrefixUnaryExpression, transformPrefixUnaryExpression],
	[ts.SyntaxKind.PropertyAccessExpression, transformPropertyAccessExpression],
	[ts.SyntaxKind.SatisfiesExpression, transformTypeExpression],
	[ts.SyntaxKind.SpreadElement, transformSpreadElement],
	[ts.SyntaxKind.StringLiteral, withoutPrereqs(transformStringLiteral)],
	[ts.SyntaxKind.SuperKeyword, transformSuperKeyword],
	[ts.SyntaxKind.TaggedTemplateExpression, transformTaggedTemplateExpression],
	[ts.SyntaxKind.TemplateExpression, transformTemplateExpression],
	[ts.SyntaxKind.ThisKeyword, withoutPrereqs(transformThisExpression)],
	[ts.SyntaxKind.TrueKeyword, transformTrueKeyword],
	[ts.SyntaxKind.TypeAssertionExpression, transformTypeExpression],
	[ts.SyntaxKind.VoidExpression, transformVoidExpression],
	[ts.SyntaxKind.YieldExpression, transformYieldExpression],
]);

export function transformExpression(state: TransformState, prereqs: Prereqs, node: ts.Expression): luau.Expression {
	const transformer = TRANSFORMER_BY_KIND.get(node.kind);
	if (transformer) {
		const expression = transformer(state, prereqs, node);

		// only operands need primitive facts, but identifiers such as self can be shared with other expressions
		// a standalone result without a contextual type has no callback target to validate
		const parent = node.parent;
		if (
			(ts.isExpressionStatement(parent) || (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name))) &&
			!luau.isAnyIdentifier(expression) &&
			!state.typeChecker.getContextualType(node)
		) {
			return expression;
		}

		const type = state.getType(node);
		validateMethodExpression(state, node, type);
		if (
			getOrSetDefault(state.multiTransformState.isPrimitiveTypeCache, type, () =>
				isDefinitelyType(type, isBooleanType, isNumberType, isStringType, isUndefinedType),
			)
		) {
			markPrimitiveValue(expression);
		}
		return expression;
	}
	assert(false, `Unknown expression: ${getKindName(node.kind)}`);
}

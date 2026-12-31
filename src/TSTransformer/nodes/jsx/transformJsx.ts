import luau from "@roblox-ts/luau-ast";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformJsxAttributes } from "TSTransformer/nodes/jsx/transformJsxAttributes";
import { getJsxChildren, transformJsxChild } from "TSTransformer/nodes/jsx/transformJsxChildren";
import { transformJsxTagName } from "TSTransformer/nodes/jsx/transformJsxTagName";
import { transformEntityName } from "TSTransformer/nodes/transformEntityName";
import { convertToIndexableExpression } from "TSTransformer/util/convertToIndexableExpression";
import { ensureTransformOrder } from "TSTransformer/util/ensureTransformOrder";
import { getBindingKey, getBindingUsage, JsxNamespaceUse } from "TSTransformer/util/evaluation/bindings";
import { effectsCommute, getEffects } from "TSTransformer/util/evaluation/effects";
import { markBinding } from "TSTransformer/util/evaluation/facts";
import { skipDownwards } from "TSTransformer/util/traversal";
import { isLuaTupleType } from "TSTransformer/util/types";
import { hasSingleValueDeclaration } from "TSTransformer/util/validateLuaTuple";
import ts from "typescript";

// synthetic JSX names carry no symbol, so resolve them at the use site
function bindJsxIdentifier(state: TransformState, node: ts.Node, id: luau.IndexableExpression) {
	if (luau.isIdentifier(id)) {
		const symbol = state.typeChecker.resolveName(id.name, node, ts.SymbolFlags.Value, false);
		if (symbol) {
			markBinding(id, symbol, getBindingKey(state, symbol, node));
		}
		return symbol;
	}
}

// resolve the synthetic factory name at the JSX site, including qualified factories
function getFactoryReference(
	checker: ts.TypeChecker,
	entity: ts.EntityName,
	site: ts.Node,
): { type: ts.Type; name: ts.Identifier; receiver?: ts.Type } | undefined {
	const name = ts.isQualifiedName(entity) ? entity.right : entity;
	const receiver = ts.isQualifiedName(entity) ? getFactoryReference(checker, entity.left, site)?.type : undefined;
	const symbol = ts.isQualifiedName(entity)
		? receiver?.getProperty(name.text)
		: checker.resolveName(name.text, site, ts.SymbolFlags.Value, false);
	if (symbol) {
		return { type: checker.getTypeOfSymbolAtLocation(symbol, site), name, receiver };
	}
}

function needsFactoryCapture(state: TransformState, node: ts.Node, factory: luau.IndexableExpression, args: Prereqs) {
	const effects = getEffects(args.statements);
	const root = luau.isPropertyAccessExpression(factory) ? factory.expression : factory;
	const symbol = bindJsxIdentifier(state, node, root);
	if (!symbol) {
		return !effectsCommute(getEffects(factory), effects);
	}

	const declaration = ts.skipAlias(symbol, state.typeChecker).valueDeclaration;
	if (luau.isPropertyAccessExpression(factory) && declaration) {
		const use = getBindingUsage(state, node.getSourceFile()).jsxNamespaceUse;
		if (ts.isModuleDeclaration(declaration)) {
			if (
				use === JsxNamespaceUse.Implicit &&
				!ts.hasSyntacticModifier(declaration, ts.ModifierFlags.Export | ts.ModifierFlags.Ambient)
			) {
				const member = state.typeChecker.getTypeOfSymbol(symbol).getProperty(factory.name);
				if (member && member.flags & ts.SymbolFlags.Function) {
					return false;
				}
			}
			if (use !== JsxNamespaceUse.Escapes || declaration.getSourceFile() !== node.getSourceFile()) {
				return effects.writesHeap;
			}
		}
		if (
			use !== JsxNamespaceUse.Escapes &&
			ts.isVariableDeclaration(declaration) &&
			declaration.initializer &&
			ts.isObjectLiteralExpression(skipDownwards(declaration.initializer))
		) {
			return effects.writesHeap || !effectsCommute(getEffects(root), effects);
		}
	}

	return !effectsCommute(getEffects(factory), effects);
}

export function transformJsx(
	state: TransformState,
	prereqs: Prereqs,
	node: ts.JsxElement | ts.JsxSelfClosingElement | ts.JsxFragment,
) {
	const entity = state.resolver.getJsxFactoryEntity(node);
	assert(entity, "Expected jsxFactoryEntity to be defined");
	let factory = convertToIndexableExpression(transformEntityName(state, entity));

	const opening = ts.isJsxElement(node) ? node.openingElement : node;
	const tag = ts.isJsxFragment(opening) ? opening.openingFragment : opening.tagName;
	const props = ts.isJsxFragment(opening) ? undefined : opening.attributes;
	const children = ts.isJsxSelfClosingElement(node) ? [] : getJsxChildren(node.children);
	const args = props?.properties.length ? [tag, props, ...children] : [tag, ...children];

	// order the tag, props and children together before moving work past the factory
	const argsPrereqs = new Prereqs();
	const expressions = ensureTransformOrder(state, argsPrereqs, args, (state, prereqs, arg) => {
		if (ts.isJsxOpeningFragment(arg)) {
			const name = state.resolver.getJsxFragmentFactoryEntity(node) ?? ts.factory.createIdentifier("Fragment");
			const fragment = convertToIndexableExpression(transformEntityName(state, name));
			bindJsxIdentifier(state, node, fragment);
			return fragment;
		}
		if (ts.isJsxTagNameExpression(arg)) {
			return transformJsxTagName(state, prereqs, arg);
		}
		if (ts.isJsxAttributes(arg)) {
			return transformJsxAttributes(state, prereqs, arg);
		}
		return transformJsxChild(state, prereqs, arg);
	});

	if (!props?.properties.length && children.length > 0) {
		expressions.splice(1, 0, luau.nil());
	}
	if (!luau.list.isEmpty(argsPrereqs.statements) && needsFactoryCapture(state, node, factory, argsPrereqs)) {
		factory = prereqs.pushToVar(factory, "fn");
	}
	prereqs.pushList(argsPrereqs.statements);
	const call = luau.call(factory, expressions);
	// JSX.Element describes the expression, not the number of values the factory returns
	const ref = getFactoryReference(state.typeChecker, entity, node);
	if (ref) {
		const signatures = ref.type.getCallSignatures();
		const tuple = isLuaTupleType(state);
		if (
			signatures.length > 0 &&
			signatures.every(
				signature =>
					tuple(signature.getReturnType()) &&
					!hasSingleValueDeclaration(state, signature, ref.name, ref.receiver),
			)
		) {
			return luau.array([call]);
		}
	}
	return call;
}

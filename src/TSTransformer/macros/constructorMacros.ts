import luau from "@roblox-ts/luau-ast";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { ConstructorMacro, MacroList } from "TSTransformer/macros/types";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { ensureTransformOrder, transformArguments } from "TSTransformer/util/ensureTransformOrder";
import { assignToMapPointer, createMapPointer } from "TSTransformer/util/pointer";
import ts from "typescript";

function wrapWeak(state: TransformState, prereqs: Prereqs, node: ts.NewExpression, macro: ConstructorMacro) {
	return luau.call(luau.globals.setmetatable, [
		macro(state, prereqs, node),
		luau.map([[luau.strings.__mode, luau.strings.k]]),
	]);
}

const ArrayConstructor: ConstructorMacro = (state, prereqs, node) => {
	if (node.arguments && node.arguments.length > 0) {
		const { args } = transformArguments(state, prereqs, node.arguments);
		return luau.call(luau.globals.table.create, args);
	}
	return luau.array();
};

const SetConstructor: ConstructorMacro = (state, prereqs, node) => {
	if (!node.arguments || node.arguments.length === 0) {
		return luau.set();
	}
	const arg = node.arguments[0];
	// spreads cause prereq array, which cannot be optimised like this
	if (ts.isArrayLiteralExpression(arg) && !arg.elements.some(ts.isSpreadElement)) {
		return luau.set(ensureTransformOrder(state, prereqs, arg.elements));
	} else {
		const id = prereqs.pushToVar(luau.set(), "set");
		const valueId = luau.tempId("v");
		prereqs.push(
			luau.create(luau.SyntaxKind.ForStatement, {
				ids: luau.list.make<luau.AnyIdentifier>(luau.tempId(), valueId),
				expression: transformExpression(state, prereqs, arg),
				statements: luau.list.make(
					luau.create(luau.SyntaxKind.Assignment, {
						left: luau.create(luau.SyntaxKind.ComputedIndexExpression, {
							expression: id,
							index: valueId,
						}),
						operator: "=",
						right: luau.bool(true),
					}),
				),
			}),
		);
		return id;
	}
};

const MapConstructor: ConstructorMacro = (state, prereqs, node) => {
	if (!node.arguments || node.arguments.length === 0) {
		return luau.map();
	}
	const arg = node.arguments[0];
	const transformed = transformExpression(state, prereqs, arg);
	// a pair from a multiple-return call has one expression even though it produces two values
	if (
		luau.isArray(transformed) &&
		luau.list.every(transformed.members, member => luau.isArray(member) && luau.list.size(member.members) === 2)
	) {
		const ptr = createMapPointer("map");
		luau.list.forEach(transformed.members, pair => {
			assert(luau.isArray(pair) && luau.list.isNonEmpty(pair.members));
			assignToMapPointer(prereqs, ptr, pair.members.head.value, pair.members.tail.value);
		});
		return ptr.value;
	} else {
		const id = prereqs.pushToVar(luau.map(), "map");
		const valueId = luau.tempId("v");
		prereqs.push(
			luau.create(luau.SyntaxKind.ForStatement, {
				ids: luau.list.make<luau.AnyIdentifier>(luau.tempId(), valueId),
				expression: transformed,
				statements: luau.list.make(
					luau.create(luau.SyntaxKind.Assignment, {
						left: luau.create(luau.SyntaxKind.ComputedIndexExpression, {
							expression: id,
							index: luau.create(luau.SyntaxKind.ComputedIndexExpression, {
								expression: valueId,
								index: luau.number(1),
							}),
						}),
						operator: "=",
						right: luau.create(luau.SyntaxKind.ComputedIndexExpression, {
							expression: valueId,
							index: luau.number(2),
						}),
					}),
				),
			}),
		);
		return id;
	}
};

const WeakRefConstructor: ConstructorMacro = (state, node) => {
	assert(node.arguments && node.arguments.length === 1);
	const arg = node.arguments[0];
	const transformed = transformExpression(state, arg);
	return luau.call(luau.globals.setmetatable, [
		luau.array([transformed]),
		// TODO: Replace luau.string("v") with luau.strings.v when added to luau-ast
		luau.map([[luau.strings.__mode, luau.string("v")]]),
	]);
};

export const CONSTRUCTOR_MACROS: MacroList<ConstructorMacro> = {
	ArrayConstructor,
	SetConstructor,
	MapConstructor,
	WeakSetConstructor: (state, prereqs, node) => wrapWeak(state, prereqs, node, SetConstructor),
	WeakMapConstructor: (state, prereqs, node) => wrapWeak(state, prereqs, node, MapConstructor),
	ReadonlyMapConstructor: MapConstructor,
	ReadonlySetConstructor: SetConstructor,
	WeakRefConstructor,
};

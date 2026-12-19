import luau from "@roblox-ts/luau-ast";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { effectsCommute, getEffects, isLateRead, NO_EFFECTS } from "TSTransformer/util/evaluation/effects";

export interface Pointer<T> {
	name: string;
	value: T;
}

export type MapPointer = Pointer<luau.Map | luau.TemporaryIdentifier>;
export type ArrayPointer = Pointer<luau.Array | luau.TemporaryIdentifier>;

export function createMapPointer(name: string): MapPointer {
	return { name, value: luau.map() };
}

export function createArrayPointer(name: string): ArrayPointer {
	return { name, value: luau.array() };
}

export function assignToMapPointer(
	prereqs: Prereqs,
	ptr: Pointer<luau.Map | luau.AnyIdentifier>,
	left: luau.Expression,
	right: luau.Expression,
) {
	// SETTABLE can read a local key from its register after evaluating the value
	const keyEffects = isLateRead(left) ? getEffects(left) : NO_EFFECTS;
	if (keyEffects !== NO_EFFECTS && !effectsCommute(keyEffects, getEffects(right))) {
		// earlier fields may change the key before this capture
		if (luau.isMap(ptr.value) && !effectsCommute(keyEffects, getEffects(ptr.value))) {
			ptr.value = prereqs.pushToVar(ptr.value, ptr.name);
		}
		left = prereqs.pushToVar(left, "key");
	}

	if (luau.isMap(ptr.value)) {
		luau.list.push(
			ptr.value.fields,
			luau.create(luau.SyntaxKind.MapField, {
				index: left,
				value: right,
			}),
		);
	} else {
		prereqs.push(
			luau.create(luau.SyntaxKind.Assignment, {
				left: luau.create(luau.SyntaxKind.ComputedIndexExpression, {
					expression: ptr.value,
					index: left,
				}),
				operator: "=",
				right,
			}),
		);
	}
}

export function disableMapInline(prereqs: Prereqs, ptr: MapPointer): asserts ptr is Pointer<luau.TemporaryIdentifier> {
	if (luau.isMap(ptr.value)) {
		ptr.value = prereqs.pushToVar(ptr.value, ptr.name);
	}
}

export function disableArrayInline(
	prereqs: Prereqs,
	ptr: ArrayPointer,
): asserts ptr is Pointer<luau.TemporaryIdentifier> {
	if (luau.isArray(ptr.value)) {
		ptr.value = prereqs.pushToVar(ptr.value, ptr.name);
	}
}

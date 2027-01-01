import luau from "@roblox-ts/luau-ast";
import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer";
import ts from "typescript";

/** names the values an iterator function returns when its tuple has a fixed width, so a native `for` loop can bind them */
export function getFixedTupleIds(state: TransformState, type: ts.Type) {
	// an alias may hide the LuaTuple type arguments and a bounded generic may have no fixed width
	const result = type.getCallSignatures()[0].getReturnType();
	const tuple =
		result.isIntersection() &&
		result.types.find((part): part is ts.TupleTypeReference => state.typeChecker.isTupleType(part))?.target;
	if (!tuple || tuple.combinedFlags & ts.ElementFlags.Variable) {
		return undefined;
	}

	const labels = tuple.labeledElementDeclarations;
	assert(labels);
	return tuple.elementFlags.map((_, i) => {
		const label = labels[i];
		const name =
			label && ts.isIdentifier(label.name) && luau.isValidIdentifier(label.name.text)
				? label.name.text
				: "element";
		return luau.tempId(name);
	});
}

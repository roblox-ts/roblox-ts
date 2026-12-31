import { assert } from "Shared/util/assert";
import { TransformState } from "TSTransformer/classes/TransformState";
import { isSymbolMutable } from "TSTransformer/util/isSymbolMutable";
import ts from "typescript";

export function arrayBindingPatternContainsMutableExports(
	state: TransformState,
	arrayBindingPattern: ts.ArrayBindingPattern,
): boolean {
	return arrayBindingPattern.elements.some(element => {
		// Omitted elements declare nothing, and nested patterns handle their own exports.
		if (!ts.isBindingElement(element) || !ts.isIdentifier(element.name)) return false;

		const symbol = state.typeChecker.getSymbolAtLocation(element.name);
		assert(symbol);
		// Mutable exports live on the exports table, so they cannot be declared as locals.
		return isSymbolMutable(state, symbol) && state.getModuleIdPropertyAccess(symbol) !== undefined;
	});
}

import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { assert } from "Shared/util/assert";
import { SYMBOL_NAMES, TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import ts from "typescript";

export function transformThisExpression(state: TransformState, node: ts.ThisExpression) {
	const symbol = state.typeChecker.getSymbolAtLocation(node);
	if (symbol === state.services.macroManager.getSymbolOrThrow(SYMBOL_NAMES.globalThis)) {
		DiagnosticService.addDiagnostic(errors.noGlobalThis(node));
	}

	let identifier: luau.AnyIdentifier | undefined = luau.globals.self;
	if (symbol) {
		const container = ts.getThisContainer(node, false, false);

		// ts.hasStaticModifier doesn't work on static blocks
		const isStatic = ts.hasStaticModifier(container) || ts.isClassStaticBlockDeclaration(container);

		// methods have their own implicit this
		if (isStatic && !ts.isMethodDeclaration(container) && ts.isClassLike(container.parent)) {
			identifier = state.classIdentifierMap.get(container.parent);
			assert(identifier);
		}
	}

	// preserve binding facts while keeping type narrowing local to this use
	return { ...identifier, parent: undefined };
}

import { TransformState } from "TSTransformer/classes/TransformState";
import ts from "typescript";

export function resolveModuleSpecifier(state: TransformState, moduleSpecifier: ts.Expression) {
	if (!ts.isStringLiteralLike(moduleSpecifier)) {
		return;
	}

	// $getModuleTree can name a module that has no regular import in this file
	const { resolvedModule } =
		state.program.getResolvedModuleFromModuleSpecifier(moduleSpecifier) ??
		ts.resolveModuleName(
			moduleSpecifier.text,
			moduleSpecifier.getSourceFile().fileName,
			state.compilerOptions,
			ts.sys,
		);
	if (resolvedModule) {
		return { resolvedModule, sourceFile: state.program.getSourceFile(resolvedModule.resolvedFileName) };
	}
}

import { assert } from "Shared/util/assert";
import { getCanonicalFileName } from "Shared/util/getCanonicalFileName";
import { getOrSetDefault } from "Shared/util/getOrSetDefault";
import ts from "typescript";

/**
 * generates a `Set<string>` of paths for changed files + dependencies
 *
 * if `incremental == false`, this will return all project files
 *
 * if `assumeChangesOnlyAffectDirectDependencies == false`, this will only check direct dependencies
 */
export function getChangedFilePaths(program: ts.BuilderProgram, pathHints?: Array<string>) {
	const compilerOptions = program.getCompilerOptions();
	const buildState = program.state;

	// buildState.referencedMap is sourceFile -> files that this file imports
	// but we need sourceFile -> files that import this file
	const reversedReferencedMap = new Map<string, Set<string>>();

	const referencedMap = buildState.referencedMap;

	if (referencedMap) {
		for (const filePath of ts.arrayFrom(referencedMap.keys())) {
			const references = referencedMap.getValues(filePath);
			assert(references);
			references.forEach((_, refFilePath) => {
				getOrSetDefault(reversedReferencedMap, refFilePath, () => new Set()).add(filePath);
			});
		}
	}

	const changedFilesSet = new Set<string>();
	const rootProgram = program.getProgram();

	const search = (filePath: string) => {
		changedFilesSet.add(filePath);
		if (buildState.fileInfos?.get(filePath as ts.Path)?.affectsGlobalScope) {
			for (const sourceFile of rootProgram.getSourceFiles()) {
				if (!rootProgram.isSourceFileDefaultLibrary(sourceFile)) {
					changedFilesSet.add(getCanonicalFileName(ts.normalizePath(sourceFile.fileName)));
				}
			}
			return;
		}
		reversedReferencedMap.get(filePath)?.forEach(refFilePath => {
			if (!changedFilesSet.has(refFilePath)) {
				changedFilesSet.add(refFilePath);
				if (compilerOptions.assumeChangesOnlyAffectDirectDependencies !== true) {
					search(refFilePath);
				}
			}
		});
	};

	if (pathHints) {
		for (const hint of pathHints) {
			search(getCanonicalFileName(ts.normalizePath(hint)));
		}
	} else {
		// both fresh builders and restored build info initialize this set
		const changed = buildState.changedFilesSet;
		assert(changed);
		changed.forEach((_, fileName) => search(fileName));
		changed.clear();
	}

	return changedFilesSet;
}

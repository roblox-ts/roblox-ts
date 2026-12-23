import { PathTranslator } from "@roblox-ts/path-translator";
import path from "path";
import { ProjectData } from "Shared/types";
import { findAncestorDir } from "Shared/util/findAncestorDir";
import { getRootDirs } from "Shared/util/getRootDirs";
import ts from "typescript";

export function createPathTranslator(
	program: ts.BuilderProgram,
	data: ProjectData,
	sourceDir = program.getProgram().getCommonSourceDirectory(),
) {
	const compilerOptions = program.getCompilerOptions();
	const rootDir = findAncestorDir([sourceDir, ...getRootDirs(compilerOptions)]);
	const outDir = compilerOptions.outDir!;
	let buildInfoPath = ts.getTsBuildInfoEmitOutputFilePath(compilerOptions);
	if (buildInfoPath !== undefined) {
		buildInfoPath = path.normalize(buildInfoPath);
	}
	const declaration = ts.getEmitDeclarations(compilerOptions);
	return new PathTranslator(rootDir, outDir, buildInfoPath, declaration, data.projectOptions.luau);
}

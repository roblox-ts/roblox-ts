import { createProjectData } from "Project";
import { createProgramFactory } from "Project/functions/createProgramFactory";
import { getChangedFilePaths } from "Project/functions/getChangedFilePaths";
import { getParsedCommandLine } from "Project/functions/getParsedCommandLine";
import { isCompilableFile } from "Project/util/isCompilableFile";
import { DEFAULT_PROJECT_OPTIONS } from "Shared/constants";
import { getCanonicalFileName } from "Shared/util/getCanonicalFileName";
import ts from "typescript";

import { expectSuccess, ReferenceFixture } from "../referenceFixture";

let fixture: ReferenceFixture;
beforeEach(() => {
	fixture = new ReferenceFixture();
});
afterEach(() => fixture.close());

it.each([false, true])("expands path hints with direct dependencies only=%s", direct => {
	fixture.project("game", [], { assumeChangesOnlyAffectDirectDependencies: direct });
	fixture.write("game/src/leaf.ts", "export const leaf = 1;");
	fixture.write("game/src/middle.ts", 'export { leaf } from "./leaf";');
	fixture.write("game/src/index.ts", 'export { leaf } from "./middle";');
	const data = createProjectData(fixture.file("game/tsconfig.json"), { ...DEFAULT_PROJECT_OPTIONS });
	const { fileNames, options } = getParsedCommandLine(data);
	const builder = createProgramFactory(data, options)(fileNames, undefined);
	const leaf = ts.normalizePath(fixture.file("game/src/leaf.ts"));
	const middle = ts.normalizePath(fixture.file("game/src/middle.ts"));
	const index = ts.normalizePath(fixture.file("game/src/index.ts"));

	const changed = getChangedFilePaths(builder, [leaf]);

	expect(changed).toEqual(new Set((direct ? [leaf, middle] : [leaf, middle, index]).map(getCanonicalFileName)));
	expect(getChangedFilePaths(builder, [leaf.replace(/\//g, "\\")])).toEqual(changed);
	expect(getChangedFilePaths(builder)).toContain(getCanonicalFileName(index));
	expect(getChangedFilePaths(builder)).toEqual(new Set());
});

it("classifies declarations separately from compilable source files", () => {
	fixture.write("src/file.d.ts", "export interface Shape {}");
	fixture.write("src/file.tsx", "export const value = 1;");

	expect(isCompilableFile(fixture.file("src/file.d.ts"))).toBe(false);
	expect(isCompilableFile(fixture.file("src/file.tsx"))).toBe(true);
});

it.each([false, true])("expands global declaration changes to all files (directOnly=%s)", direct => {
	fixture.project("game", [], { assumeChangesOnlyAffectDirectDependencies: direct });
	fixture.write("game/src/values.d.ts", "declare function values(): number;");
	fixture.write("game/src/other.ts", "export const other = 1;");
	const data = createProjectData(fixture.file("game/tsconfig.json"), { ...DEFAULT_PROJECT_OPTIONS });
	const { fileNames, options } = getParsedCommandLine(data);
	const builder = createProgramFactory(data, options)(fileNames, undefined);
	const values = ts.normalizePath(fixture.file("game/src/values.d.ts"));
	const changed = getChangedFilePaths(builder, [values]);

	expect(changed).toContain(getCanonicalFileName(values));
	expect(changed).toContain(getCanonicalFileName(ts.normalizePath(fixture.file("game/src/index.ts"))));
	expect(changed).toContain(getCanonicalFileName(ts.normalizePath(fixture.file("game/src/other.ts"))));
});

it.each([
	[
		"global script",
		"declare function values(): [number, string];",
		"declare function values(): LuaTuple<[number, string]>;",
	],
	[
		"global augmentation",
		"export {}; declare global { function values(): [number, string]; }",
		"export {}; declare global { function values(): LuaTuple<[number, string]>; }",
	],
])("re-emits files affected by a changed %s", (_, before, after) => {
	fixture.project("game");
	fixture.write("game/src/values.d.ts", before);
	fixture.write("game/src/main.ts", "const [a, b] = values();\nprint(a, b);");
	const build = fixture.createBuild();

	expectSuccess(build.build());
	fixture.write("game/src/values.d.ts", after);
	expectSuccess(build.build());

	expect(fixture.read("out/game/main.luau")).toBe("local a, b = values()\nprint(a, b)\nreturn nil\n");
});

it("tracks changed scripts in builders without a module dependency map", () => {
	fixture.write("script.ts", "const value = 1;");
	const options = { noLib: true, module: ts.ModuleKind.None, types: [] };
	const builder = ts.createEmitAndSemanticDiagnosticsBuilderProgram(
		[fixture.file("script.ts")],
		options,
		ts.createIncrementalCompilerHost(options),
	);

	expect(getChangedFilePaths(builder)).toEqual(
		new Set([getCanonicalFileName(ts.normalizePath(fixture.file("script.ts")))]),
	);
	expect(getChangedFilePaths(builder)).toEqual(new Set());
});

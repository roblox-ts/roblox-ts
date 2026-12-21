import { execFileSync } from "child_process";
import fs from "fs-extra";
import path from "path";
import { createProjectProgram } from "Project";
import { compileFiles } from "Project/functions/compileFiles";
import { createPathTranslator } from "Project/functions/createPathTranslator";
import { createProgramFactory } from "Project/functions/createProgramFactory";
import * as constants from "Shared/constants";
import ts from "typescript";

import { expectSuccess, ReferenceFixture } from "../referenceFixture";

let fixture: ReferenceFixture;
beforeEach(() => {
	fixture = new ReferenceFixture();
});
afterEach(() => fixture.close());

it("releases replaced programs while retaining the current builder", () => {
	fixture.project("game");

	// a subprocess enables collection without changing the Jest process or its compiler instances
	const output = execFileSync(
		process.execPath,
		[
			"--expose-gc",
			"-e",
			`const assert = require("assert");
const fs = require("fs");
const { setImmediate } = require("timers/promises");
const { createProgramFactory } = require(process.argv[1]);
const { ProjectBuild } = require(process.argv[2]);
const build = new ProjectBuild(process.argv[3], JSON.parse(process.argv[4]));
const sourceFile = process.argv[5];
(async () => {
	try {
		const { data, config } = build.graph.root;
		const create = createProgramFactory(data, config.options);
		let builder = create(config.fileNames, config.options);
		assert.equal(builder.getSemanticDiagnostics().length, 0);
		const previous = new WeakRef(builder.getProgram());
		fs.writeFileSync(sourceFile, "export const value = 2;");
		builder = create(config.fileNames, config.options, undefined, builder);
		assert.equal(builder.getSemanticDiagnostics().length, 0);
		for (let attempt = 0; attempt < 3; attempt++) {
			await setImmediate();
			global.gc();
		}
		assert.equal(previous.deref() === undefined, true, "previous program remains reachable");
		assert.equal(builder.getProgram().getSourceFile(sourceFile).text, "export const value = 2;");
		console.log("previous program released");
	} finally {
		build.close();
	}
})();`,
			path.join(constants.PACKAGE_ROOT, "out/Project/functions/createProgramFactory.js"),
			path.join(constants.PACKAGE_ROOT, "out/Project/classes/ProjectBuild.js"),
			fixture.file("game/tsconfig.json"),
			JSON.stringify(fixture.options()),
			fixture.file("game/src/index.ts"),
		],
		{ encoding: "utf8" },
	);

	expect(output.trim()).toBe("previous program released");
});

it.each(["out/game", "out/shared/runtime"])("rejects --noInclude at %s even before a runtime exists", folder => {
	fixture.project("shared");
	fixture.project("game", ["shared"]);
	fixture.rojo({ include: { $path: folder } });
	const includePath = fixture.file(folder);
	const createBuild = () => fixture.createBuild({ noInclude: true, includePath });

	expect(createBuild).toThrow(/--noInclude.*includePath.*outside.*outDir/);

	expectSuccess(fixture.createBuild({ includePath }).build());
	expect(createBuild).toThrow(/--noInclude.*includePath.*outside.*outDir/);
	expect(fs.existsSync(path.join(includePath, "RuntimeLib.luau"))).toBe(true);
});

it("leaves a separately provided runtime alone with --noInclude", () => {
	fixture.project("game");
	fixture.write("include/RuntimeLib.luau", "return {}");

	expectSuccess(fixture.createBuild({ noInclude: true }).build());
	expect(fixture.read("include/RuntimeLib.luau")).toBe("return {}");
});

it.each([false, true])("cleans up stale package runtimes (noInclude: %s)", noInclude => {
	fixture.project("game");
	fixture.write("out/game/RuntimeLib.luau", "return {}");
	const build = fixture.createBuild({
		type: constants.ProjectType.Package,
		noInclude,
		includePath: fixture.file("out/game"),
	});

	expectSuccess(build.build());
	expect(fs.existsSync(fixture.file("out/game/RuntimeLib.luau"))).toBe(false);
});

it("keeps bundled files when includePath is a junction into outDir", () => {
	fixture.project("game");
	fs.ensureDirSync(fixture.file("out/game/runtime"));
	fs.ensureSymlinkSync(fixture.file("out/game/runtime"), fixture.file("include"), "junction");
	fixture.write("out/game/runtime/stale.luau", "return 0");

	expectSuccess(fixture.createBuild().build());
	expect(fs.existsSync(fixture.file("include/RuntimeLib.luau"))).toBe(true);
	expect(fs.existsSync(fixture.file("include/stale.luau"))).toBe(false);
	expect(() => fixture.createBuild({ noInclude: true })).toThrow(/--noInclude.*outside.*outDir/);
});

it.each([
	{ includePath: "out/game/include", luau: false },
	{ includePath: "out/game/include", luau: true },
	{ includePath: "out/game", luau: false },
	{ includePath: "out/game", luau: true },
])(
	"preserves bundled runtime files at $includePath while cleaning stale output (luau=$luau)",
	({ includePath, luau }) => {
		fixture.project("game");
		fixture.write("game/src/orphan.ts", "export const orphan = 1;");
		fixture.rojo({ include: { $path: includePath } });
		const runtime = fixture.file("runtime");
		fs.copySync(constants.INCLUDE_PATH, runtime);
		fixture.write("runtime/helpers/nested.luau", "return 42");
		fixture.write("runtime/helpers/legacy.lua", "return 24");
		fixture.write("runtime/helpers/data.json", '{"value": 42}');
		const installation = jest.replaceProperty(constants, "INCLUDE_PATH", runtime);

		try {
			const build = fixture.createBuild({ includePath: fixture.file(includePath), luau });
			const extension = luau ? "luau" : "lua";
			expectSuccess(build.build());

			for (const name of ["Promise", "RuntimeLib"]) {
				expect(fs.existsSync(fixture.file(`${includePath}/${name}.${extension}`))).toBe(true);
			}

			fs.removeSync(fixture.file("game/src/orphan.ts"));

			expectSuccess(build.build());
			expect(fixture.read(`${includePath}/helpers/nested.${extension}`)).toBe("return 42");
			expect(fixture.read(`${includePath}/helpers/legacy.lua`)).toBe("return 24");
			expect(fixture.read(`${includePath}/helpers/data.json`)).toBe('{"value": 42}');
			expect(fs.existsSync(fixture.file(`out/game/orphan.${extension}`))).toBe(false);
			for (const name of ["Promise", "RuntimeLib"]) {
				expect(fs.existsSync(fixture.file(`${includePath}/${name}.${extension}`))).toBe(true);
			}
		} finally {
			installation.restore();
		}
	},
);

it("reloads transformer options and removes and restores a transformed dependency", () => {
	fixture.project("shared", [], { plugins: [{ transform: "../plugin.cjs", value: 1 }] });
	fixture.project("game", ["shared"]);
	fixture.write("shared/src/index.ts", "export const value = PLACEHOLDER;");
	fixture.write(
		"plugin.cjs",
		`module.exports = (program, config, { ts }) => context => source => {
	const visit = node => ts.isIdentifier(node) && node.text === "PLACEHOLDER"
		? ts.factory.createNumericLiteral(config.value) : ts.visitEachChild(node, visit, context);
	return ts.visitNode(source, visit);
};`,
	);
	const build = fixture.createBuild();
	expectSuccess(build.build());
	expect(fixture.read("out/shared/init.luau")).toContain("value = 1");

	const sharedConfig = fs.readJsonSync(fixture.file("shared/tsconfig.json"));
	sharedConfig.compilerOptions.plugins[0].value = 2;
	fixture.json("shared/tsconfig.json", sharedConfig);

	expectSuccess(build.build());
	expect(fixture.read("out/shared/init.luau")).toContain("value = 2");
	expect(fixture.read("out/shared/index.d.ts")).toContain("value = 2");

	const gameConfig = fs.readJsonSync(fixture.file("game/tsconfig.json"));
	fixture.json("game/tsconfig.json", { ...gameConfig, references: [] });

	expectSuccess(build.build());

	sharedConfig.compilerOptions.plugins[0].value = 3;
	fixture.json("shared/tsconfig.json", sharedConfig);
	fixture.json("game/tsconfig.json", gameConfig);

	expectSuccess(build.build());
	expect(fixture.read("out/shared/init.luau")).toContain("value = 3");
	expect(fixture.read("out/shared/index.d.ts")).toContain("value = 3");
});

it("recovers a deleted external declaration in a transformed project", () => {
	fixture.project("game", [], { plugins: [{ transform: "../plugin.cjs" }] });
	fixture.write("plugin.cjs", "module.exports = () => () => source => source;");
	fixture.write("external/types.d.ts", "export interface Named { name: string; }");
	fixture.write(
		"game/src/index.ts",
		'import type { Named } from "../../external/types"; export const value: Named = { name: "before" };',
	);
	const build = fixture.createBuild();
	expectSuccess(build.build());
	const output = fixture.read("out/game/init.luau");

	fs.removeSync(fixture.file("external/types.d.ts"));
	fixture.write("game/src/index.ts", fixture.read("game/src/index.ts").replace("before", "after"));

	const result = build.build();

	expect(result.emitSkipped).toBe(true);
	expect(result.diagnostics.map(diagnostic => diagnostic.code)).toContain(2307);
	expect(fixture.read("out/game/init.luau")).toBe(output);

	fixture.write("external/types.d.ts", "export interface Named { name: string; }");

	expectSuccess(build.build());
	expect(fixture.read("out/game/init.luau")).toContain('name = "after"');
});

it("preserves output when emitting one file discovers a declaration error in another file", () => {
	fixture.project("game", [], { declaration: true, noEmitOnError: true });
	fixture.write("game/src/other.ts", "export const Other = class { value = 1; };");
	const build = fixture.createBuild();
	expectSuccess(build.build());
	const output = fixture.read("out/game/init.luau");
	const declaration = fixture.read("out/game/index.d.ts");

	fixture.write("game/src/index.ts", "export const value = 2;");
	fixture.write("game/src/other.ts", "export const Other = class { private value = 1; };");
	const data = build.graph.root.data;
	const program = createProjectProgram(data);
	const source = program.getSourceFile(fixture.file("game/src/index.ts"));
	if (!source) {
		throw new Error("Missing entrypoint");
	}

	const result = compileFiles(program.getProgram(), data, createPathTranslator(program, data), [source]);

	expect(result.emitSkipped).toBe(true);
	expect(result.diagnostics.map(diagnostic => diagnostic.code)).toContain(4094);
	expect(fixture.read("out/game/init.luau")).toBe(output);
	expect(fixture.read("out/game/index.d.ts")).toBe(declaration);
});

it("preserves a supplied host's resolution invalidation hook across rebuilds", () => {
	fixture.project("game");
	fixture.write("external/types.d.ts", "export interface Options { value: number; }");
	fixture.write(
		"game/src/index.ts",
		'import type { Options } from "../../external/types"; export const value: Options = { value: 1 };',
	);
	const { data, config } = fixture.createBuild().graph.root;
	const host = ts.createIncrementalCompilerHost(config.options);
	const invalidate = jest.fn(() => true);
	host.hasInvalidatedResolutions = invalidate;
	const getSourceFile = host.getSourceFile;
	const create = createProgramFactory(data, config.options);
	const before = create(config.fileNames, config.options, host);
	expect(before.getSemanticDiagnostics()).toEqual([]);

	fixture.write("external/types.d.ts", "export interface Options { value: string; }");
	const after = create(config.fileNames, config.options, host, before);

	expect(after.getSemanticDiagnostics().map(diagnostic => diagnostic.code)).toContain(2322);
	expect(invalidate).toHaveBeenCalled();
	expect(host.hasInvalidatedResolutions).toBe(invalidate);
	expect(host.getSourceFile).toBe(getSourceFile);
});

it("reuses redirected declarations for duplicate package installations", () => {
	fixture.project("game");
	for (const name of ["left", "right"]) {
		const root = `node_modules/@rbxts/${name}`;
		fixture.json(`${root}/package.json`, { name: `@rbxts/${name}`, version: "1.0.0", types: "index.d.ts" });
		fixture.write(`${root}/index.d.ts`, 'export { Value } from "@rbxts/duplicate";');
		fixture.json(`${root}/node_modules/@rbxts/duplicate/package.json`, {
			name: "@rbxts/duplicate",
			version: "1.0.0",
			types: "index.d.ts",
		});
		fixture.write(
			`${root}/node_modules/@rbxts/duplicate/index.d.ts`,
			"export declare class Value { private identity: unknown; }",
		);
	}
	const source =
		'import type { Value as Left } from "@rbxts/left"; import type { Value as Right } from "@rbxts/right"; export function convert(value: Left): Right { return value; }';
	fixture.write("game/src/index.ts", source);
	const build = fixture.createBuild();
	expectSuccess(build.build());

	fixture.write("game/src/index.ts", `${source}\nexport const changed = true;`);

	expectSuccess(build.build([fixture.file("game/src/index.ts")]));
	expect(fixture.read("out/game/init.luau")).toContain("changed = true");
});

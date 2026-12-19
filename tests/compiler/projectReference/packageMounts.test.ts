import fs from "fs-extra";

import { expectSuccess, ReferenceFixture } from "../referenceFixture";

let fixture: ReferenceFixture;
const store = "node_modules/.pnpm/probe@1/node_modules/@rbxts/probe";
beforeEach(() => {
	fixture = new ReferenceFixture();
	fixture.project("game");
	fixture.write("game/src/index.ts", 'import { answer } from "@rbxts/probe"; export const result = answer;');
});
afterEach(() => fixture.close());

function installPackage(extension = "lua") {
	fixture.json(`${store}/package.json`, {
		name: "@rbxts/probe",
		version: "1.0.0",
		types: "index.d.ts",
		main: `init.${extension}`,
	});
	fixture.write(`${store}/index.d.ts`, "export declare const answer: number;");
	fixture.write(`${store}/init.${extension}`, "return { answer = 42 }");
	fs.ensureSymlinkSync(fixture.file(store), fixture.file("node_modules/@rbxts/probe"), "junction");
}

function modules(packagePath: string) {
	return { $className: "Folder", "@rbxts": { $className: "Folder", probe: { $path: packagePath } } };
}

function compileWithScope() {
	fixture.rojo({ node_modules: { $className: "Folder", "@rbxts": { $path: "node_modules/@rbxts" } } });
	expectSuccess(fixture.createBuild().build());
	return fixture.read("out/game/init.luau");
}

it.each(["lua", "luau"])("resolves a pnpm package mounted by its real path with a %s entry point", extension => {
	installPackage(extension);
	fixture.rojo({ node_modules: modules(store) });

	expectSuccess(fixture.createBuild().build());
	expect(fixture.read("out/game/init.luau")).toContain('"node_modules", "@rbxts", "probe"');
});

it.each([
	["a", "workspace"],
	["z", "workspace"],
	["a", "node_modules/@rbxts/host"],
])("uses the importing file's package link when %s.ts imports types from %s", (file, host) => {
	installPackage();

	// source file order determines which symlink TypeScript records first
	fs.ensureSymlinkSync(fixture.file(store), fixture.file(`${host}/node_modules/@rbxts/probe`), "junction");
	fixture.write(`${host}/index.d.ts`, 'export { answer } from "@rbxts/probe";');
	fixture.write(`game/src/${file}.ts`, `export type { answer } from "../../${host}";`);

	expect(compileWithScope()).toContain(
		'TS.import(script, game:GetService("ReplicatedStorage"), "node_modules", "@rbxts", "probe").answer',
	);
});

it("skips a package alias outside the configured scopes", () => {
	installPackage();
	fs.ensureSymlinkSync(fixture.file(store), fixture.file("node_modules/@other/probe"), "junction");
	fixture.write("game/src/a.ts", 'export type { answer } from "@other/probe";');

	expect(compileWithScope()).toContain(
		'TS.import(script, game:GetService("ReplicatedStorage"), "node_modules", "@rbxts", "probe").answer',
	);
});

it("preserves a mounted subpath when a type-only import uses the direct link", () => {
	installPackage();
	fs.ensureSymlinkSync(fixture.file(store), fixture.file("node_modules/@rbxts/host/probe"), "junction");
	fixture.rojo({
		node_modules: { $className: "Folder", "@rbxts": { host: { $path: "node_modules/@rbxts/host" } } },
	});
	fixture.write("game/src/index.ts", 'import { answer } from "@rbxts/host/probe"; export const result = answer;');
	fixture.write("game/src/types.ts", 'export type { answer } from "@rbxts/probe";');

	expectSuccess(fixture.createBuild().build());
	expect(fixture.read("out/game/init.luau")).toContain('"node_modules", "@rbxts", "host", "probe").answer');
});

it.each([
	'import { answer } from "@rbxts/alias"; print(answer);',
	'export const tree = $getModuleTree("@rbxts/alias");',
])("preserves both paths to a shared package for %s", statement => {
	installPackage();
	fs.ensureSymlinkSync(fixture.file(store), fixture.file("node_modules/@rbxts/alias"), "junction");
	fixture.write("game/src/index.ts", `import "@rbxts/probe"; ${statement}`);

	const output = compileWithScope();
	expect(output).toContain('"node_modules", "@rbxts", "probe"');
	expect(output).toContain('"node_modules", "@rbxts", "alias"');
});

it("reports the hoisted symlink when the game has no local package", () => {
	installPackage();
	fixture.json("game/package.json", { name: "game" });

	const result = fixture.createBuild().build();
	expect(result.emitSkipped).toBe(true);
	expect(result.diagnostics.map(diagnostic => diagnostic.messageText).join("\n")).toContain(
		`through this symlink: ${fixture.file("node_modules/@rbxts/probe/index.d.ts")}`,
	);
});

it("prefers an explicit virtual mount over a real-path mount", () => {
	installPackage();
	fixture.rojo({ node_modules: modules("node_modules/@rbxts/probe") });
	const rojo = fs.readJsonSync(fixture.file("default.project.json"));
	rojo.tree.ServerStorage = { $className: "ServerStorage", node_modules: modules(store) };
	fixture.json("default.project.json", rojo);

	expectSuccess(fixture.createBuild().build());
	expect(fixture.read("out/game/init.luau")).toContain('game:GetService("ReplicatedStorage"), "node_modules"');
});

it("still rejects server-only modules resolved through a real path", () => {
	installPackage();
	const rojo = fs.readJsonSync(fixture.file("default.project.json"));
	rojo.tree.ServerStorage = { $className: "ServerStorage", node_modules: modules(store) };
	fixture.json("default.project.json", rojo);

	const result = fixture.createBuild().build();
	expect(result.emitSkipped).toBe(true);
	expect(result.diagnostics.map(diagnostic => diagnostic.messageText).join("\n")).toContain(
		"Cannot import a server file from a shared or client location",
	);
});

it("still requires the npm scope layout for real-path mounts", () => {
	installPackage();
	fixture.rojo({ misplaced: { $path: store } });

	const result = fixture.createBuild().build();
	expect(result.emitSkipped).toBe(true);
	expect(result.diagnostics.map(diagnostic => diagnostic.messageText).join("\n")).toContain(
		"Imported package Roblox path is missing an npm scope",
	);
});

it("reports an unmapped package whose runtime entry point directory is missing", () => {
	installPackage();
	const packageJson = fs.readJsonSync(fixture.file(`${store}/package.json`));
	packageJson.main = "missing/init.lua";
	fixture.json(`${store}/package.json`, packageJson);

	const result = fixture.createBuild().build();
	expect(result.emitSkipped).toBe(true);
	expect(result.diagnostics.map(diagnostic => diagnostic.messageText).join("\n")).toContain(
		"Could not find Rojo data",
	);
});

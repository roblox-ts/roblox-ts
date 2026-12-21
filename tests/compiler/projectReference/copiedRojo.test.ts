import fs from "fs-extra";

import { expectSuccess, ReferenceFixture, startWatch } from "../referenceFixture";

jest.setTimeout(30000);

let fixture: ReferenceFixture;
const source = "shared/src/default.project.json";
const output = "out/shared/default.project.json";

function mount(name: string) {
	fixture.json(source, { name: "nested", tree: { $className: "Folder", [name]: { $path: "value.luau" } } });
}

beforeEach(() => {
	fixture = new ReferenceFixture();
	fixture.project("shared");
	fs.renameSync(fixture.file("shared/src/index.ts"), fixture.file("shared/src/value.ts"));
	fixture.project("game", ["shared"]);
	fixture.write("game/src/index.ts", 'import { value } from "../../shared/src/value"; export const result = value;');
});
afterEach(() => fixture.close());

it("removes a copied project on a fresh build without writing extra files", () => {
	mount("before");
	expectSuccess(fixture.createBuild().build());
	expect(fs.readdirSync(fixture.file("out/shared")).sort()).toEqual([
		"default.project.json",
		"value.d.ts",
		"value.luau",
	]);
	expect(fixture.read("out/game/init.luau")).toContain('"shared", "before"');

	fs.removeSync(fixture.file(source));
	expectSuccess(fixture.createBuild().build());

	expect(fs.existsSync(fixture.file(output))).toBe(false);
	expect(fixture.read("out/game/init.luau")).toContain('"shared", "value").value');
});

it("preserves a working copy after malformed JSON and picks up its repair on a fresh build", () => {
	mount("before");
	expectSuccess(fixture.createBuild().build());
	const before = fixture.read(output);

	fixture.write(source, "{");
	const result = fixture.createBuild().build();
	expect(result.emitSkipped).toBe(true);
	expect(result.diagnostics[0].messageText).toContain(fixture.file(source));
	expect(fixture.read(output)).toBe(before);
	expect(fixture.read("out/game/init.luau")).toContain('"shared", "before"');

	mount("after");
	expectSuccess(fixture.createBuild().build());
	expect(fixture.read("out/game/init.luau")).toContain('"shared", "after"');
});

it("recovers and removes a nested project while watching", async () => {
	const watch = await startWatch(fixture);
	try {
		await watch.edit(() => fixture.write(source, "{"));
		expect(watch.log.slice(watch.log.lastIndexOf("Found "))).toContain("Found 1 error");
		expect(fs.existsSync(fixture.file(output))).toBe(false);

		await watch.edit(() => mount("repaired"));
		expect(fixture.read("out/game/init.luau")).toContain('"shared", "repaired"');

		await watch.edit(() => fs.removeSync(fixture.file(source)));
		expect(fs.existsSync(fixture.file(output))).toBe(false);
		expect(fixture.read("out/game/init.luau")).toContain('"shared", "value").value');
	} finally {
		await watch.close();
	}
});

it("removes a referenced mount without a source only inside outDir", () => {
	const config = fs.readJsonSync(fixture.file("shared/tsconfig.json"));
	config.compilerOptions.declarationDir = "../declarations/shared";
	fixture.json("shared/tsconfig.json", config);

	const manual = "declarations/shared/manual.project.json";
	fixture.rojo({ extra: { $path: { optional: output } }, manual: { $path: manual } });
	fixture.json(manual, { name: "manual", tree: { $className: "Folder" } });
	fixture.json(output, { name: "stale", tree: { $className: "Folder", custom: { $path: "value.luau" } } });

	expectSuccess(fixture.createBuild().build());
	expect(fs.existsSync(fixture.file(output))).toBe(false);
	expect(fs.existsSync(fixture.file(manual))).toBe(true);
	expect(fixture.read("out/game/init.luau")).toContain('"shared", "value").value');
});

it.each([
	["shared", "shared", "deploy.project.json"],
	["shared", "linked", "deploy.project.json"],
	["linked", "shared", "custom.json"],
])("rejects a deployment when outDir is %s and the selected config is %s/%s", (outDir, directory, file) => {
	const config = fs.readJsonSync(fixture.file("shared/tsconfig.json"));
	config.compilerOptions.outDir = `../out/${outDir}`;
	fixture.json("shared/tsconfig.json", config);

	fs.moveSync(fixture.file("default.project.json"), fixture.file(`out/shared/${file}`));
	fs.ensureSymlinkSync(fixture.file("out/shared"), fixture.file("out/linked"), "junction");

	const rojo = fixture.file(`out/${directory}/${file}`);
	expect(() => fixture.createBuild({ rojo })).toThrow(/selected Rojo project.*outside.*outDir/);
	expect(fs.existsSync(rojo)).toBe(true);

	fs.removeSync(rojo);
	expect(() => fixture.createBuild({ rojo })).toThrow(/selected Rojo project.*outside.*outDir/);
});

it("resolves a library's own imports and its consumer's imports on the first build of each layout", () => {
	fixture.write("shared/src/api.ts", 'import { value } from "./value"; export const result = value;');
	fixture.write("game/src/index.ts", 'import { result } from "../../shared/src/api"; export const output = result;');

	for (const name of ["before", "after"]) {
		fixture.json(source, {
			name: "nested",
			tree: { $className: "Folder", main: { $path: "api.luau" }, [name]: { $path: "value.luau" } },
		});
		expectSuccess(fixture.createBuild().build());
		expect(fixture.read("out/shared/api.luau")).toContain(`"shared", "${name}").value`);
		expect(fixture.read("out/game/init.luau")).toContain('"shared", "main").result');
	}

	fs.removeSync(fixture.file(source));
	expectSuccess(fixture.createBuild().build());
	expect(fixture.read("out/shared/api.luau")).toContain('"shared", "value").value');
	expect(fixture.read("out/game/init.luau")).toContain('"shared", "api").result');
});

it("restores the previous mount after a resolver error without retrying its own writes", async () => {
	mount("before");
	const watch = await startWatch(fixture);
	try {
		const before = fixture.read(output);
		await watch.edit(() => fixture.json(source, { name: "invalid", tree: { $path: {} } }));
		expect(watch.log.slice(watch.log.lastIndexOf("Found "))).toContain("Found 1 error");
		expect(fixture.read(output)).toBe(before);
		await watch.expectNoBuild(() => {});

		await watch.edit(() => mount("repaired"));
		expect(fixture.read("out/game/init.luau")).toContain('"shared", "repaired"');
	} finally {
		await watch.close();
	}
});

it("discards new copies if the owning project cannot compile", () => {
	mount("first");
	fixture.write("shared/src/value.ts", "export const value: string = 1;");
	expect(fixture.createBuild().build().emitSkipped).toBe(true);
	expect(fs.existsSync(fixture.file(output))).toBe(false);
});

it("restores an edited orphan if its owner fails and removes it after repair", () => {
	mount("before");
	expectSuccess(fixture.createBuild().build());
	fs.removeSync(fixture.file(source));
	fixture.json(output, { name: "edited", tree: { $className: "Folder", custom: { $path: "value.luau" } } });
	const edited = fixture.read(output);

	fixture.write("shared/src/value.ts", "export const value: string = 1;");
	expect(fixture.createBuild().build().emitSkipped).toBe(true);
	expect(fixture.read(output)).toBe(edited);

	fixture.write("shared/src/value.ts", "export const value = 2;");
	expectSuccess(fixture.createBuild().build());
	expect(fs.existsSync(fixture.file(output))).toBe(false);
	expect(fixture.read("out/game/init.luau")).toContain('"shared", "value").value');
});

it("does not replace a directory in place of a copied project", () => {
	fixture.rojo({ shared: { $path: "out/shared/value.luau" } });
	mount("first");
	fs.ensureDirSync(fixture.file(output));

	const result = fixture.createBuild().build();
	expect(result.diagnostics[0].messageText).toContain("Cannot replace");
	expect(fs.statSync(fixture.file(output)).isDirectory()).toBe(true);
});

it.each([false, true])("rejects a linked project before reading or writing it (source present: %s)", present => {
	if (present) {
		mount("first");
	}
	fixture.json("other.json", { name: "other", tree: { $className: "Folder" } });
	fs.ensureSymlinkSync(fixture.file("other.json"), fixture.file(output), "file");

	expect(() => fixture.createBuild()).toThrow(/symbolic link.*outDir/);
	expect(fs.readJsonSync(fixture.file("other.json")).name).toBe("other");
});

it("rejects a junction before emitting imports through a mount that cleanup would remove", () => {
	fixture.json("external/default.project.json", {
		name: "nested",
		tree: { $className: "Folder", custom: { $path: "../value.luau" } },
	});
	const link = fixture.file("out/shared/mount");
	fs.ensureSymlinkSync(fixture.file("external"), link, "junction");

	expect(() => fixture.createBuild()).toThrow(/junction.*mount.*outDir/);
	expect(fs.existsSync(fixture.file("out/game/init.luau"))).toBe(false);
	expect(fs.existsSync(fixture.file("external/default.project.json"))).toBe(true);

	fs.unlinkSync(link);
	expectSuccess(fixture.createBuild().build());
	expect(fixture.read("out/game/init.luau")).toContain('"shared", "value").value');
});

it("copies a linked source asset as a regular file and accepts the next build", () => {
	fixture.write("external.txt", "hello");
	fs.ensureSymlinkSync(fixture.file("external.txt"), fixture.file("shared/src/nested/asset.txt"), "file");

	expectSuccess(fixture.createBuild().build());
	expect(fs.lstatSync(fixture.file("out/shared/nested/asset.txt")).isFile()).toBe(true);
	expect(fixture.read("out/shared/nested/asset.txt")).toBe("hello");
	expectSuccess(fixture.createBuild().build());
});

it.each(["child/child.project.json", "child"])("resolves a newly copied project that mounts %s", child => {
	fixture.rojo({ shared: { $path: output } });
	fixture.json(source, { name: "nested", tree: { $className: "Folder", sub: { $path: child } } });
	fixture.json("shared/src/child/child.project.json", {
		name: "nested",
		tree: { $className: "Folder", custom: { $path: "../value.luau" } },
	});

	expectSuccess(fixture.createBuild().build());
	expect(fixture.read("out/game/init.luau")).toContain('"custom").value');
});

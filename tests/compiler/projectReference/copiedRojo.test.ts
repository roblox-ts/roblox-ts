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

it("removes a copied project on a fresh build without removing a hand-maintained mount", () => {
	fixture.rojo({ manual: { $path: "out/shared/manual.project.json" } });
	fixture.json("out/shared/manual.project.json", { name: "manual", tree: { $className: "Folder" } });
	mount("before");
	expectSuccess(fixture.createBuild().build());
	expect(fixture.read("out/game/init.luau")).toContain('"shared", "before"');

	fs.removeSync(fixture.file(source));
	expectSuccess(fixture.createBuild().build());

	expect(fs.existsSync(fixture.file(output))).toBe(false);
	expect(fs.existsSync(fixture.file("out/shared/manual.project.json"))).toBe(true);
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

it("keeps an output config that has been edited since the last copy", () => {
	mount("before");
	expectSuccess(fixture.createBuild().build());

	fs.removeSync(fixture.file(source));
	fixture.json(output, { name: "manual", tree: { $className: "Folder", custom: { $path: "value.luau" } } });
	expectSuccess(fixture.createBuild().build());
	expect(fixture.read("out/game/init.luau")).toContain('"shared", "custom"');
});

it.each([".rbxtsc-rojo", ".rbxtsc-rojo/module.ts"])(
	"rejects %s colliding with the copy manifest before writing output",
	file => {
		mount("nested");
		fixture.write(`shared/src/${file}`, "export const asset = 1;");

		const result = fixture.createBuild().build();
		expect(result.emitSkipped).toBe(true);
		expect(result.diagnostics[0].messageText).toContain("reserved for tracking copied Rojo projects");
		expect(fs.existsSync(fixture.file(output))).toBe(false);
	},
);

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
	expect(fs.existsSync(fixture.file("out/shared/.rbxtsc-rojo"))).toBe(false);
});

it("keeps a sibling project hidden by a copied default project", () => {
	fixture.json("out/shared/manual.project.json", { name: "manual", tree: { $className: "Folder" } });
	mount("before");
	expectSuccess(fixture.createBuild().build());
	expectSuccess(fixture.createBuild().build());
	fs.removeSync(fixture.file(source));
	expectSuccess(fixture.createBuild().build());
	expect(fs.existsSync(fixture.file("out/shared/manual.project.json"))).toBe(true);
});

it("reserves the manifest path only when tracking copies", () => {
	fixture.write("shared/src/.rbxtsc-rojo/asset.txt", "asset");
	expectSuccess(fixture.createBuild().build());
	expectSuccess(fixture.createBuild().build());

	mount("first");
	const result = fixture.createBuild().build();
	expect(result.diagnostics[0].messageText).toContain("reserved for tracking copied Rojo projects");
	expect(fixture.read("out/shared/.rbxtsc-rojo/asset.txt")).toBe("asset");
});

it("does not write through a symlink in place of a copied project", () => {
	mount("first");
	fixture.json("other.json", { name: "other", tree: { $className: "Folder" } });
	fs.ensureSymlinkSync(fixture.file("other.json"), fixture.file(output), "file");
	const result = fixture.createBuild().build();
	expect(result.diagnostics[0].messageText).toContain("Cannot replace");
	expect(fs.readJsonSync(fixture.file("other.json")).name).toBe("other");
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

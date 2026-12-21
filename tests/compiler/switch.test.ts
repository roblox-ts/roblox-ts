import { execFileSync } from "child_process";
import fs from "fs-extra";
import os from "os";
import path from "path";

import { createTestProject } from "./createTestProject";

// runs the module's `run` export with Lune and returns what it prints
function runWithLune(source: string) {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rbxts-switch-"));
	try {
		fs.writeFileSync(path.join(directory, "switch.luau"), createTestProject().compileSource(source));
		fs.writeFileSync(path.join(directory, "main.luau"), `print(require("./switch").run())`);
		return execFileSync("lune", ["run", path.join(directory, "main.luau")], { encoding: "utf8" }).trim();
	} finally {
		fs.removeSync(directory);
	}
}

it.each([
	[
		"boolean cases with a mutable local",
		`let value = true as boolean; switch (value) { case true: value = false; case false: print(value); }`,
	],
	[
		"literal cases with a parameter",
		`function handle(kind: "a" | "b" | "c") {
			switch (kind) {
				case "a": return 1;
				case "b":
				case "c": return 2;
				default: return 0;
			}
		}`,
	],
	[
		"wrapped numeric and template literal cases",
		"function handle(value: number | string) { switch ((value)) { case (1 as number): return 1; case `two`: return 2; } }",
	],
])("avoids operand captures for %s", (_name, source) => {
	const output = createTestProject().compileSource(source);
	expect(output).not.toContain("local _exp");
	expect(output).toMatchSnapshot();
});

it("emits enum case values directly", () => {
	const project = createTestProject();
	const output = project.compileSource(`
		enum Kind {
			A = "A",
			B = "B",
		}
		function handle(value: Kind | "missing", enumAlias: typeof Kind) {
			switch (value) {
				case "missing":
					break;
				case Kind.A:
					break;
				case Kind["B"]:
					break;
				case enumAlias.B:
					break;
			}
		}
	`);
	expect(output).toMatchSnapshot();
});

it.each([
	[
		"case assignments",
		`function handle(value: number) { switch (value) { case (value = 2): return "two"; default: return "original"; } }`,
	],
	[
		"case calls that mutate the parameter",
		`function handle(value: number) {
			function change() { value = 2; return 0; }
			switch (value) { case change(): return "zero"; case 2: return "two"; default: return "original"; }
		}`,
	],
	[
		"hoisted declarations that shadow the operand",
		`function handle(value: string) {
			switch (value) {
				case "a": let value: string | undefined = "inner";
				case "b": return value;
			}
		}`,
	],
	[
		"property operands with literal cases",
		`function handle(value: { kind: string }) { switch (value.kind) { case "a": return 1; case "b": return 2; } }`,
	],
])("retains operand captures for %s", (_name, source) => {
	const output = createTestProject().compileSource(source);
	expect(output).toContain("local _exp");
	expect(output).toMatchSnapshot();
});

it("omits the fallthrough flag when a case only falls into default", () => {
	const output = createTestProject().compileSource(`
		function handle(value: number) {
			switch (value) {
				case 1:
					print("one");
					break;
				case 2:
					print("two");
				default:
					print("default");
			}
		}
	`);
	expect(output).not.toContain("_fallthrough");
	expect(output).toMatchSnapshot();
});

it("keeps the fallthrough flag when a case falls into another case", () => {
	const output = createTestProject().compileSource(`
		function handle(value: number) {
			switch (value) {
				case 1:
					print("one");
				case 2:
					print("two");
					break;
				default:
					print("default");
			}
		}
	`);
	expect(output).toContain("_fallthrough");
	expect(output).toMatchSnapshot();
});

it("tests cases after default before selecting default", () => {
	const output = createTestProject().compileSource(`
		function label() {
			return "c";
		}
		export function middle(v: string) {
			switch (v) {
				case "a":
					return 10;
				default:
					return 30;
				case label():
					return 20;
			}
		}
	`);
	expect(output).toMatchSnapshot();
});

it.each([
	[
		"default falls into a case",
		`function handle(value: number) { switch (value) { default: print("default"); case 1: print("one"); break; } }`,
	],
	[
		"a case after default falls into another case",
		`function handle(value: number) { switch (value) { default: return; case 1: print("one"); case 2: print("two"); } }`,
	],
])("declares the fallthrough flag when %s", (_name, source) => {
	const output = createTestProject().compileSource(source);
	expect(output).toContain("local _fallthrough = false");
	expect(output).toMatchSnapshot();
});

it("hoists declarations from default after the case comparisons", () => {
	const output = createTestProject().compileSource(`
		function handle(value: string) {
			const operand = value;
			switch (operand) {
				case "a":
					return "a";
				default:
					let operand: string | undefined = "default";
				case "b":
					return operand;
			}
		}
	`);
	expect(output).toMatchSnapshot();
});

it.each([
	[
		"a braced default that returns before a case",
		`function handle(value: number) { switch (value) { default: { return 1;
			// fallback
		} case 2: return 2; } }`,
	],
	[
		"a braced default that breaks before a case",
		`function handle(value: number) { switch (value) { default: { break;
			// fallback
		} case 2: return 2; } }`,
	],
	[
		"a braced case that returns before default",
		`function handle(value: number) { switch (value) { case 1: { return 1;
			// one
		} default: return 0; case 2: return 2; } }`,
	],
	[
		"a braced case that returns before another case",
		`function handle(value: number) { switch (value) { case 1: { return 1;
			// one
		} case 2: return 2; } }`,
	],
])("does not fall through from %s with a trailing comment", (_name, source) => {
	const output = createTestProject().compileSource(source);
	expect(output).not.toContain("_fallthrough = true");
	expect(output).toMatchSnapshot();
});

it("keeps one case value local at a time after default", () => {
	const labels = Array.from({ length: 300 }, (_, i) => `case label(${i}): return ${i};`).join("\n");
	const output = runWithLune(`
		let calls = 0;
		function label(n: number) {
			calls++;
			return n;
		}
		function classify(value: number) {
			switch (value) {
				default: return -1;
				${labels}
			}
		}
		function count(value: number) {
			calls = 0;
			return \`\${classify(value)}:\${calls}\`;
		}
		export function run() {
			return [count(0), count(150), count(299), count(-5)].join(",");
		}
	`);
	expect(output).toBe("0:1,150:151,299:300,-1:300");
});

it("does not nest the comparisons of literal cases after default", () => {
	const labels = Array.from({ length: 1100 }, (_, i) => `case ${i}: return ${i};`).join("\n");
	const output = runWithLune(`
		function classify(value: number) {
			switch (value) {
				default: return -1;
				${labels}
			}
		}
		export function run() {
			return [classify(0), classify(1099), classify(-5)].join(",");
		}
	`);
	expect(output).toBe("0,1099,-1");
});

it("scopes each case value after default to its own comparison", () => {
	const output = createTestProject().compileSource(`
		function label(name: string) {
			return name;
		}
		function handle(value: string) {
			switch (value) {
				default:
					return 0;
				case label("a"):
					return 1;
				case label("b"):
					return 2;
			}
		}
	`);
	expect(output).toMatchSnapshot();
});

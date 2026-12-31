import { createTestProject } from "./createTestProject";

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
		"exported constant operands",
		`export const kind = "a" as "a" | "b"; switch (kind) { case "a": print(1); break; case "b": print(2); }`,
	],
	[
		"nested block declarations that shadow a constant operand",
		`function handle(value: string) {
			const key = value;
			switch (key) {
				case "a": { const key = "inner"; return key; }
				case "b": return key;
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
		"hoisted declarations that shadow a constant operand",
		`function handle(value: string) {
			const key = value;
			switch (key) {
				case "a": let key: string | undefined = "inner";
				case "b": return key;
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

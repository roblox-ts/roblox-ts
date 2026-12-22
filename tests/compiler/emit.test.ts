// keep tests alphabetized by name to match Jest's snapshot ordering
import { COMPILER_VERSION, DEFAULT_PROJECT_OPTIONS } from "Shared/constants";

import { createTestProject } from "./createTestProject";
import { expectSuccess, ReferenceFixture } from "./referenceFixture";

it("emits a module export", () => {
	const project = createTestProject();
	const output = project.compileSource('export const message = "hello";');
	expect(output).toMatchSnapshot();
});

it("emits consecutive writes after mixed array and iterable spreads", () => {
	const project = createTestProject();
	const output = project.compileSource(`
		declare const array: number[];
		declare const set: Set<number>;
		const values = [...array, 1, ...array, 2, ...set, 3, ...array];
	`);

	expect(output).toMatchSnapshot();
});

it("emits the compiler version header by default", () => {
	const project = createTestProject(DEFAULT_PROJECT_OPTIONS);
	const output = project.compileSource("print(1);");

	expect(output).toBe(`-- Compiled with roblox-ts v${COMPILER_VERSION}\nprint(1)\nreturn nil\n`);
});

it("formats JSDoc comments without delimiters or gutters", () => {
	const project = createTestProject();
	const output = project.compileSource(`
		/**
		 * Adds two numbers.
		 * @example
		 *   add(1, 2)
		 */
		export function add(a: number, b: number) {
			/** One line */
			return a + b;
		}

		/** Text after the delimiter
		 * continues here
		 **/
		print(add(1, 2));
	`);

	expect(output).toMatchSnapshot();
});

it("formats plain block comments without source indentation", () => {
	const project = createTestProject();
	const output = project.compileSource(`
		/*
		 * Copyright
		 */
		/* first line
		   second line */
		function run() {
			/*
				indented content
					nested content
			*/
			print(1);
		}
		run();
	`);

	expect(output).toMatchSnapshot();
});

it("handles block comments longer than JavaScript's argument limit", () => {
	const project = createTestProject();
	const source = `/*\n${" content\n".repeat(150_000)}*/\nprint(1);`;

	const output = project.compileSource(source);

	expect(output.startsWith("--[[\n\tcontent\n")).toBe(true);
	expect(output.endsWith("\tcontent\n]]\nprint(1)\nreturn nil\n")).toBe(true);
});

it("keeps blank lines inside block comments", () => {
	const project = createTestProject();
	const output = project.compileSource("/**\n * first paragraph\n *\n * second paragraph\n */\nprint(1);");

	// the renderer decides whether a blank line is indented
	expect(output).toMatch(/^--\[\[\n\tfirst paragraph\n\t*\n\tsecond paragraph\n\]\]$/m);
});

it("normalizes CRLF line endings in block comments", () => {
	const project = createTestProject();
	const output = project.compileSource("/**\r\n * first\r\n * second\r\n */\r\nprint(1);\r\n");

	// snapshots normalize line endings, which would hide a leftover \r
	expect(output).toBe("--[[\n\tfirst\n\tsecond\n]]\nprint(1)\nreturn nil\n");
});

it("places Luau directives before the compiler header", () => {
	const project = createTestProject();
	const source = "//!strict\n//!native\nexport const value = 1;";
	const output = project.compileSource(source);

	expect(output).toMatchSnapshot();

	const projectWithHeader = createTestProject({ noCompilerHeader: false });
	expect(projectWithHeader.compileSource(source)).toBe(
		`--!strict\n--!native\n-- Compiled with roblox-ts v${COMPILER_VERSION}\nlocal value = 1\nreturn {\n\tvalue = value,\n}\n`,
	);
});

it("keeps detached comments and directives, and drops comments attached to erased statements", () => {
	const project = createTestProject({ noCompilerHeader: false });
	const source = [
		"//!strict",
		"// File header",
		"",
		"/** Type alias documentation */",
		"type Value = number;",
		"",
		"// Section header",
		"",
		"// Interface documentation",
		"interface Named { name: string }",
		"",
		"// Printed value",
		"print(1);",
		"// End of file",
		"",
	].join("\n");

	expect(project.compileSource(source)).toBe(
		`--!strict\n-- Compiled with roblox-ts v${COMPILER_VERSION}\n-- File header\n-- Section header\n-- Printed value\nprint(1)\n-- End of file\nreturn nil\n`,
	);
});

it("keeps attached Luau directives when the first statement is erased", () => {
	const project = createTestProject();
	const source = "//!native\n// Erased declaration\ndeclare const value: number;\nprint(1);";

	expect(project.compileSource(source)).toBe("--!native\nprint(1)\nreturn nil\n");
});

it.each(["!strict", "[[ note"])("renders a one-line block comment starting with %s after a space", text => {
	for (const source of [`/*${text}*/`, `/*\n${text}\n*/`]) {
		const project = createTestProject();
		const output = project.compileSource(`${source}\nprint(1);`);

		// --!strict would be a Luau directive and --[[ would comment out the code after it
		expect(output).toBe(`-- ${text}\nprint(1)\nreturn nil\n`);
	}
});

it.each([false, true])("respects removeComments: %s for leading and trailing comments", removeComments => {
	const fixture = new ReferenceFixture();
	try {
		fixture.project("game", [], { removeComments });
		fixture.write("game/src/index.ts", "// before\nprint(1);\n// after\n");

		expectSuccess(fixture.createBuild().build());

		const output = fixture.read("out/game/init.luau");
		expect(output.includes("-- before")).toBe(!removeComments);
		expect(output.includes("-- after")).toBe(!removeComments);
		expect(output).toContain("print(1)");
	} finally {
		fixture.close();
	}
});

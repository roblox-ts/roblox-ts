import { createTestProject } from "./createTestProject";

const project = createTestProject();

it.each([
	[
		"computed targets with inline operands",
		`declare const values: number[];
		declare function target(): { n: number };
		declare function key(): number;
		declare function add(): number;
		values[key()] += values[1];
		values[key()] += 20;
		target().n *= add();`,
	],
	[
		"expanded reads and writes",
		`declare function target(): number[];
		declare function key(): number;
		declare const values: number[];
		target()[key()] += (values[0] = 5);
		target()[key()] |= values[1];
		const result = (values[key()] += values[1]);`,
	],
	[
		"stable keys and local results",
		`declare const values: Record<string, number>;
		declare const key: string;
		declare function add(): number;
		const sum = (values[key] += add());
		let flags = 7;
		const masked = (flags &= 3);`,
	],
])("emits compound assignments for %s", (name, source) => {
	expect(project.compileSource(source)).toMatchSnapshot();
});

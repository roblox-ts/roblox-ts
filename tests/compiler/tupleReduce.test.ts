import { createTestProject } from "./createTestProject";

it("leaves scalar reductions unchanged", () => {
	const output = createTestProject().compileSource(`
		declare const values: number[];
		export const total = values.reduce((sum, value) => sum + value, 0);
	`);

	expect(output).toMatchSnapshot();
});

it("stores all reducer return values in the accumulator", () => {
	const output = createTestProject().compileSource(`
		declare const values: Array<LuaTuple<[number, string]>>;
		export function reduce() { return values.reduce(previous => previous); }
	`);

	expect(output).toMatchSnapshot();
});

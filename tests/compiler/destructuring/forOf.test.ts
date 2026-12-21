import { createTestProject } from "../createTestProject";

it("applies for-of assignment defaults before storing the yielded value", () => {
	const output = createTestProject().compileSource(`
		declare const iterator: IterableFunction<LuaTuple<[number, number?]>>;
		declare function target(): number[];
		declare function key(): number;
		declare function fallback(): number;
		let value = 7;
		for ([, value = value + 1] of iterator) { print(value); }
		for ([, target()[key()] = fallback()] of iterator) {}
	`);

	expect(output).toMatchSnapshot();
});

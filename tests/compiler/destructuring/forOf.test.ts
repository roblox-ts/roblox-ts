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

it("applies for-of binding defaults before nested destructuring", () => {
	const output = createTestProject().compileSource(`
		declare const iterator: IterableFunction<LuaTuple<[number, number[]?, { value: number }?]>>;
		for (const [key, [a] = [key], { value: b } = { value: a }] of iterator) {
			print(a, b);
		}
	`);

	expect(output).toMatchSnapshot();
});

it("declares only forward references before for-of binding defaults", () => {
	const output = createTestProject().compileSource(`
		declare const iterator: IterableFunction<LuaTuple<[number, (() => number)?, number[]?]>>;
		for (const [key, read = (): number => value, [value] = [key]] of iterator) {
			print(read());
		}
		for (const [key, read = (): number => key, [value] = [read()]] of iterator) {
			print(value);
		}
	`);

	expect(output).toMatchSnapshot();
});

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

it("tracks writes through wrapped for-of targets in closures", () => {
	const project = createTestProject();
	function compile(target: string) {
		return project.compileSource(`
			declare const map: Map<number[], number>;
			declare const iterator: IterableFunction<LuaTuple<[number, number?]>>;
			let target = [0];
			function fallback() {
				for ([${target}] of map) {}
				return 1;
			}
			for ([, target[0] = fallback()] of iterator) {}
		`);
	}

	const plain = compile("target");
	expect(compile("target as number[]")).toBe(plain);
	expect(compile("target satisfies number[]")).toBe(plain);
	expect(plain).toMatchSnapshot();
});

it("keeps wrapped for-of assignment targets equivalent to plain targets", () => {
	const project = createTestProject();
	function compile(targets: string) {
		return project.compileSource(`
			declare const map: Map<number, number>;
			declare const values: number[];
			let key = 0;
			let i = 0;
			for ([${targets}] of map) { print(key); }
		`);
	}

	const plain = compile("key, values[i++]");
	expect(compile("(key), (values[i++])")).toBe(plain);
	expect(compile("key as number, values[i++]!")).toBe(plain);
	expect(plain).toMatchSnapshot();
});

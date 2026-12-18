import { createTestProject } from "./createTestProject";

it("collects multiple returns in explicit callbacks and keeps stored results intact", () => {
	const output = createTestProject().compileSource(`
		type Pair = LuaTuple<[number, number]>;
		declare const keys: number[];
		declare const pairs: Map<number, Pair>;
		declare const pair: Pair;
		function read(key: number): Pair { return pairs.get(key)!; }
		export const rows = keys.map(key => read(key));
		export const filtered = keys.mapFiltered(key => read(key));
		export const reduced = keys.reduce((prev, key) => pairs.get(key)!, pair);
	`);

	expect(output).toMatchSnapshot();
});

it("keeps stored tables and missing entries in a single value", () => {
	const output = createTestProject().compileSource(`
		type Pair = LuaTuple<[number, number]>;
		declare const keys: number[];
		declare const pairs: Map<number, Pair>;
		declare const pair: Pair;
		function keep<T>(value: T): T { return value; }
		declare function consume(value: Pair): void;
		function read(): Pair { return pairs.get(1)!; }
		consume(keep(pair));
		consume(read());
		export const rows = keys.map(() => keep(pair));
		export const filtered = keys.mapFiltered(key => pairs.get(key));
		export const reduced = keys.reduce(prev => keep(prev), pair);
	`);

	expect(output).toMatchSnapshot();
});

it("respects declaration-only producers and ordinary tuple return types", () => {
	const output = createTestProject().compileSource(`
		type Pair = LuaTuple<[number, number]>;
		declare function read(): Pair;
		declare const entries: Map<number, Pair>;
		declare function run<T>(fn: () => T): T;
		function plain(): [number, number] { return entries.get(1)!; }
		const [a, b] = read();
		const item = (read())[1];
		const direct = run(() => read());
		const alias = read;
		const forwarded = alias();
		const stored = plain();
	`);

	expect(output).toMatchSnapshot();
});

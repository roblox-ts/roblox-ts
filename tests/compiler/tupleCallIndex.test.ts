import { createTestProject } from "./createTestProject";

it("captures all tuple returns before a conflicting index", () => {
	const output = createTestProject().compileSource(`
		declare function log(): void;
		function pair(): LuaTuple<[number, number]> { log(); return $tuple(7, 8); }
		declare function key(): number;
		const value = (pair())[key()];
	`);

	expect(output).toMatchSnapshot();
});

it("uses an explicit function to unpack a stored generic result", () => {
	const output = createTestProject().compileSource(`
		type Pair = LuaTuple<[number, number]>;
		declare const p: Pair;
		function keep<T>(v: T) { return v; }
		function capture<T>(v: T) { return () => v; }
		const source = capture(p);
		const stored: () => Pair = () => source();
		const [first, second] = (stored());
		const [a, b] = keep(p);
		const direct = keep(p)[1];
		const grouped = (stored())[1];
		const optional = stored?.()![1];
	`);

	expect(output).toMatchSnapshot();
});

it("packs unpacked returns only when the index crosses an optional chain boundary", () => {
	const output = createTestProject().compileSource(`
		type Pair = LuaTuple<[number, number]>;
		declare const values: Map<number, Pair>;
		function read(): Pair { return values.get(1)!; }
		const [a, b] = (read());
		const direct = read()[1];
		const grouped = ((read()))[1];
		const optional = read?.()![1];
		const boundary = (read?.()!)[1];
	`);

	expect(output).toMatchSnapshot();
});

it("distinguishes overloaded multiple returns from nullable table returns", () => {
	const output = createTestProject().compileSource(`
		type Pair = LuaTuple<[number, number]>;
		declare function make(): { (): Pair; (n: number): Pair };
		const overloaded = make();
		function maybe(raw: boolean): Pair | undefined {
			if (!raw) { return; }
			return $tuple(7, 8);
		}
		function fail(): Pair { throw "unavailable"; }
		const value = (overloaded())[1];
		const nullable = maybe(true)![1];
		const never = fail()[1];
	`);

	expect(output).toMatchSnapshot();
});

it("adapts tuple values at concrete and generic return boundaries", () => {
	const output = createTestProject().compileSource(`
		type Pair = LuaTuple<[number, number]>;
		function pair(): Pair { return $tuple(7, 8); }
		function keep<T>(value: T): T { return value; }
		function read(): Pair { return keep(pair()); }
		declare function invoke<T>(callback: () => T): T;
		const stored = (read())[1];
		const forwarded = invoke(() => pair())[1];
	`);

	expect(output).toMatchSnapshot();
});

it("selects tuple returns directly when the index can run first", () => {
	const output = createTestProject().compileSource(`
		function pair(): LuaTuple<[number, number]> { return $tuple(7, 8); }
		let i = 0;
		const first = (pair())[0];
		const second = (pair())[1];
		const dynamic = (pair())[i++];
		const bare = pair()[i++];
	`);

	expect(output).toMatchSnapshot();
});

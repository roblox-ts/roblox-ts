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

it("distinguishes a stored pair from a forwarded multiple return", () => {
	const output = createTestProject().compileSource(`
		type Pair = LuaTuple<[number, number]>;
		function pair(): Pair { return $tuple(7, 8); }
		function keep<T>(value: T): T { return value; }
		function read(): [number, number] { return keep<[number, number]>(pair()); }
		declare function invoke<T extends Pair>(callback: () => T): T;
		const stored = (read())[1];
		const forwarded = invoke(pair)[1];
	`);

	expect(output).toMatchSnapshot();
});

it("selects constant tuple indices directly and uses a table for dynamic indices", () => {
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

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

it("preserves the existing convention for calls with ambiguous returns", () => {
	const output = createTestProject().compileSource(`
		type Pair = LuaTuple<[number, number]>;
		function pair(): Pair { return $tuple(7, 8); }
		function keep<T>(value: T): T { return value; }
		function read(): Pair { return keep(pair()); }
		declare function invoke<T>(callback: () => T): T;
		const stored = (read())[1];
		const forwarded = invoke(pair)[1];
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

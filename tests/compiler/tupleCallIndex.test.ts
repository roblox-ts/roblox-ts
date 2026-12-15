import { createTestProject } from "./createTestProject";

it("captures all tuple returns before a conflicting index", () => {
	const output = createTestProject().compileSource(`
		declare function pair(): LuaTuple<[number, number]>;
		declare function key(): number;
		const value = (pair())[key()];
	`);

	expect(output).toMatchSnapshot();
});

it("indexes stored generic returns and ordinary arrays without capturing them", () => {
	const output = createTestProject().compileSource(`
		declare function pair(): LuaTuple<[number, number]>;
		declare function array(): number[];
		function keep<T>(value: T): T { return value; }
		const second = (keep(pair()))[1];
		const first = keep(pair())[0];
		const element = array()[1];
	`);

	expect(output).toMatchSnapshot();
});

it("normalizes ambiguous generic tuple returns regardless of parentheses", () => {
	const output = createTestProject().compileSource(`
		type Pair = LuaTuple<[number, number]>;
		declare function pair(): Pair;
		declare function choose<T>(value: T, callback: () => T): T;
		declare function read<T>(): T;
		const forwarded = choose(pair(), pair)[1];
		const stored = (choose(pair(), pair))[1];
		const unknown = (read<Pair>())[1];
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

it("keeps the existing convention when a single table can itself be a tuple element", () => {
	const output = createTestProject().compileSource(`
		declare function read<T>(): T;
		type One = LuaTuple<[number[]]>;
		type Optional = LuaTuple<[number[], number?]>;
		const first = read<One>()[0];
		const stored = (read<Optional>())[0];
	`);

	expect(output).toMatchSnapshot();
});

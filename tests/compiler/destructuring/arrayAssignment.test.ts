import { createTestProject } from "../createTestProject";

// keep tests alphabetized by name to match Jest's snapshot ordering
it("captures array values before destination prerequisites", () => {
	const output = createTestProject().compileSource(`
		declare function target(): { value: string };
		declare let separator: string;
		[target().value] = [["a", "b"].join(separator)];
	`);

	expect(output).toMatchSnapshot();
});

it("captures instance field writes but keeps static initialization separate", () => {
	const output = createTestProject().compileSource(`
		let serial = 0;
		let count = 0;
		class Item {
			static readonly initial = ++count;
			readonly id = ++serial;
		}
		let before: number;
		[before] = [serial, new Item()];
		[before] = [count, new Item()];
	`);

	expect(output).toMatchSnapshot();
});

it("captures late member values before later calls", () => {
	const output = createTestProject().compileSource(`
		let n = 7;
		const obj = { x: 0, y: 0 };
		function change() { n++; return 9; }
		[obj.x, obj.y] = [n, change()];
		[obj.x, obj.y] = [1, n];
	`);

	expect(output).toMatchSnapshot();
});

it("captures only values that cross conflicting destination effects", () => {
	const output = createTestProject().compileSource(`
		let n = 1;
		const obj = { x: 0 };
		function target() { n++; return obj; }
		[n, target().x] = [n, 7];
		[n, target().x] = [3, n];
		let other = 0;
		function read() { return n; }
		[n, other] = [3, read()];
		[n, other] = [other, n];
	`);

	expect(output).toMatchSnapshot();
});

it("captures tuple returns before destination prerequisites", () => {
	const output = createTestProject().compileSource(`
		declare function target(): { value: number };
		declare function values(): LuaTuple<[number, number, number]>;
		let last: number;
		[target().value, , last] = values();
	`);

	expect(output).toMatchSnapshot();
});

it("captures wrapped tuple returns without dropping omitted positions", () => {
	const output = createTestProject().compileSource(`
		declare function target(): { value: number };
		declare function values(): LuaTuple<[number, undefined, number]>;
		let last: number;
		[target().value, , last] = identity<[number, undefined, number]>(values());
	`);

	expect(output).toMatchSnapshot();
});

it("keeps independent literal values inline", () => {
	const output = createTestProject().compileSource(`
		declare function target(): { value: number };
		let other: number;
		[target().value, other] = [1, 2];
	`);

	expect(output).toMatchSnapshot();
});

it("keeps simple defaults and omitted values compact", () => {
	const output = createTestProject().compileSource(`
		let a = 0;
		let b = 1;
		declare let value: number | undefined;
		[a = 3, b = 4] = [value, 2];
		[a, , b = a] = [5, 6, undefined];
		[[a], b] = [[3], a];
		[a, , b] = [b, 0, a];
	`);

	expect(output).toMatchSnapshot();
});

it("keeps simple swaps inline", () => {
	const output = createTestProject().compileSource(`
		let a = 1;
		let b = 2;
		[a, b] = [b, a];
	`);

	expect(output).toMatchSnapshot();
});

it("keeps simple tuple assignments inline", () => {
	const output = createTestProject().compileSource(`
		declare function values(): LuaTuple<[number, number]>;
		let first: number;
		let second: number;
		[first, second] = values();
	`);

	expect(output).toMatchSnapshot();
});

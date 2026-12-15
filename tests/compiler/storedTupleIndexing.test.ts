import { createTestProject } from "./createTestProject";

it("captures stored LuaTuples only when the key can reassign them", () => {
	const output = createTestProject().compileSource(`
		declare function pair(value: number): LuaTuple<[number, number]>;
		let tuple = pair(8);
		function key() { tuple = pair(9); return 1; }
		function plainKey() { return 1; }

		const saved = tuple;
		const plain = tuple[plainKey()];
		const original = tuple[key()];
		const stable = saved[key()];
	`);

	expect(output).toMatchSnapshot();
});

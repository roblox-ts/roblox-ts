import { createTestProject } from "../createTestProject";

it("assigns mutable exports when array destructuring a tuple or array literal", () => {
	const output = createTestProject().compileSource(`
		declare function pair(): LuaTuple<[number, number]>;
		export let [a, b] = pair();
		let [c, d] = [3, 4];
		export { c, d };
		export let [e, , f] = [5, 6, 7];
		export const [g, h] = pair();
		let [i, j] = pair();
	`);

	expect(output).toMatchSnapshot();
});

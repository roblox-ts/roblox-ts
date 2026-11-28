import { createTestProject } from "./createTestProject";

it("wraps JSX elements whose factory returns a LuaTuple like calls that return one", () => {
	const output = createTestProject().compileSource(`
		/* @jsx createTuple */
		function createTuple(tag: string) {
			return $tuple(tag, 1);
		}
		declare global {
			namespace JSX {
				interface IntrinsicElements {
					frame: {};
				}
				type Element = LuaTuple<[string, number]>;
			}
		}
		const element = <frame />;
		print(element[0]);
		print((<frame />)[1]);
		<frame />;
		function make() {
			return <frame />;
		}
		const [tag, count] = <frame />;
		print(make(), tag, count);
		export {};
	`);

	expect(output).toMatchSnapshot();
});

it("indexes a parenthesized LuaTuple call like an unparenthesized one", () => {
	const output = createTestProject().compileSource(`
		function pair() {
			return $tuple("first", 2);
		}
		print((pair())[0], (pair())[1], pair()[1]);
		export {};
	`);

	expect(output).toMatchSnapshot();
});

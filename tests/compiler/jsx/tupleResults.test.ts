import { createTestProject } from "../createTestProject";

it("checks nested factory signatures independently of the JSX.Element alias", () => {
	const output = createTestProject().compileSource(`
		/** @jsx ui.factories.make */
		const ui = { factories: { make(): LuaTuple<[undefined, string]> { return $tuple(undefined, "second"); } } };
		declare namespace ui {
			namespace JSX {
				type Element = [undefined, string];
				interface IntrinsicElements { pair: {} }
			}
		}
		const stored = <pair />;
		print(stored[1]);
	`);

	expect(output).toMatchSnapshot();
});

it("keeps generic single-value factory members unboxed", () => {
	const output = createTestProject().compileSource(`
		/** @jsx api.make */
		type Pair = LuaTuple<[number, string]>;
		type Read<T> = () => T;
		interface Holder<T extends { value: unknown }> { make: Read<T["value"]> }
		declare const api: Holder<{ value: Pair }>;
		declare namespace api {
			namespace JSX {
				type Element = Pair;
				interface IntrinsicElements { pair: {} }
			}
		}
		const stored = <pair />;
		print(stored[1]);
	`);

	expect(output).toContain('local stored = api.make("pair")');
});

it("keeps single-table JSX results under type assertions", () => {
	const output = createTestProject().compileSource(`
		/** @jsx createPair */
		function createPair(): [number, string] { return [7, "second"]; }
		declare namespace createPair {
			namespace JSX {
				type Element = [number, string];
				interface IntrinsicElements { pair: {} }
			}
		}
		const stored = <pair />;
		const asserted = <pair /> as LuaTuple<[number, string]>;
		print(stored[1], asserted[1]);
	`);

	expect(output).toMatchSnapshot();
});

it("preserves multiple return values from JSX factories", () => {
	const output = createTestProject().compileSource(`
		/** @jsx createPair */
		/** @jsxFrag Fragment */
		function Fragment(): LuaTuple<[number, string]> { return $tuple(0, "fragment"); }
		let calls = 0;
		function createPair() {
			calls++;
			return $tuple(7, "second");
		}
		declare namespace createPair {
			namespace JSX {
				type Element = LuaTuple<[number, string]>;
				interface IntrinsicElements { pair: {} }
			}
		}
		const stored = <pair />;
		assert(stored[0] === 7 && stored[1] === "second");
		const widened = <pair /> as [number, string];
		const fragment = <></>;
		const indexed = (<pair />)[1];
		const [a, b] = <pair></pair>;
		function forward(): LuaTuple<[number, string]> { return <pair />; }
		const [c, d] = forward();
		<pair />;
		assert(calls === 7);
		print(widened[1], fragment[1], indexed, a, b, c, d);
	`);

	expect(output).toMatchSnapshot();
});

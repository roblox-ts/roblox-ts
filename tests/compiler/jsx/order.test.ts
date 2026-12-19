import { createTestProject } from "../createTestProject";

it("captures only JSX arguments that conflict with later prerequisites", () => {
	const project = createTestProject();
	const output = project.compileSource(`
		interface Props { value: number }
		declare namespace React {
			function createElement(tag: unknown, props: Props, child: number): number;
			namespace JSX {
				type Element = number;
				interface IntrinsicElements { box: Props }
			}
		}
		function Box(props: Props) { return props.value; }
		let n = 1;
		const initial = n;
		export const simple = <box value={n}>{n}</box>;
		export const stable = <Box value={initial}>{n++}</Box>;
		export const changing = <Box value={n}>{n++}</Box>;
		export const firstProp = <box value={n++} />;
		export const spread = <box {...{ value: n }} />;
	`);

	expect(output).toMatchSnapshot();
});

it("saves a replaceable factory only when hoisted work can replace it", () => {
	const project = createTestProject();
	const output = project.compileSource(`
		interface Props { value: number }
		function first(_tag: unknown, props: Props, child: number) { return props.value + child; }
		const React = { createElement: first };
		declare namespace React {
			namespace JSX {
				type Element = number;
				interface IntrinsicElements { box: Props }
			}
		}
		function swap() { React.createElement = () => 99; return 1; }
		let n = 2;
		export const stable = <box value={1}>{n++}</box>;
		export const changing = <box value={swap()}>{n++}</box>;
	`);

	expect(output).toMatchSnapshot();
});

it("keeps a private namespace inline until the factory can escape", () => {
	const project = createTestProject();
	const compile = (change: string) =>
		project.compileSource(`
			namespace React {
				export namespace JSX {
					export type Element = number;
					export interface IntrinsicElements { box: { value: number } }
				}
				export function createElement(_tag: unknown, props: { value: number }) { return props.value; }
			}
			let n = 0;
			function update() { ${change} return n++; }
			export const result = <box value={update()}>{n++}</box>;
		`);

	expect(compile("")).toContain('local result = React.createElement("box",');
	expect(compile("const alias = React; alias.createElement = () => 9;")).toContain("local _fn = React.createElement");
});

it("selects a nested custom factory before a prop replaces it", () => {
	const project = createTestProject();
	const output = project.compileSource(`
		/** @jsx ui.render.create */
		const ui = { render: { create: () => 1 } };
		declare namespace ui {
			namespace JSX {
				type Element = number;
				interface IntrinsicElements { box: { value: number } }
			}
		}
		function replace() { ui.render.create = () => 2; return 0; }
		let n = 0;
		export const result = <box value={replace()}>{n++}</box>;
	`);

	expect(output).toContain("local _fn = ui.render.create");
});

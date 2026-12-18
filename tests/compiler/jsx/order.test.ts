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
	`);

	expect(output).toMatchSnapshot();
});

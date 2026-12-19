import { createTestProject } from "./createTestProject";

it("captures a direct callee only when a nested argument changes its input", () => {
	const output = createTestProject().compileSource(`
		function get(value: number) { return (arg: number) => value + arg; }
		declare function id(value: number): number;
		let x = 1;
		let other = 2;
		get(x)(id(other++));
		get(x)(id(x++));
	`);

	expect(output).toMatchSnapshot();
});

it("captures constructors and tags only when later prerequisites conflict", () => {
	const output = createTestProject().compileSource(`
		declare const Box: new (value?: number) => object;
		declare function tag(strings: TemplateStringsArray, value?: number): number;
		declare const boxes: Array<typeof Box>;
		declare const tags: Array<typeof tag>;
		let i = 0;
		new Box;
		tag\`plain\`;
		new Box(i++);
		tag\`value \${i++}\`;
		new boxes[i](i);
		tags[i]\`value \${i}\`;
		new boxes[i](i++);
		tags[i]\`value \${i++}\`;
	`);

	expect(output).toMatchSnapshot();
});

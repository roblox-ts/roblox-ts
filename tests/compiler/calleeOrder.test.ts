import { createTestProject } from "./createTestProject";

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

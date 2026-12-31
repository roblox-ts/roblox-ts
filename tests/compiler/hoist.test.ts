import { createTestProject } from "./createTestProject";

it("hoists local bindings in parameter default initializers without hoisting parameters", () => {
	const project = createTestProject();
	const output = project.compileSource(`
		function selfReference(read = () => {
			const closure: () => unknown = () => closure;
			return closure;
		}) {
			return read();
		}
		function forwardReference({ read } = {
			read: () => {
				const get = () => value;
				const { nested: [value] } = { nested: [42] };
				return get();
			},
		}) {
			return read();
		}
		function ordinaryParameter(value: number, { nested: [other] }: { nested: [number] }) {
			return (() => value + other)();
		}
		const result = selfReference();
		print(result() === result, forwardReference(), ordinaryParameter(5, { nested: [6] }));
	`);
	expect(output).toMatchSnapshot();
});

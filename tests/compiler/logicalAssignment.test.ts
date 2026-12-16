import { createTestProject } from "./createTestProject";

it("captures a logical assignment receiver before a rebinding call", () => {
	const output = createTestProject().compileSource(`
		const first = [0], second = [2];
		let ref = first, i = 0;
		function rhs() {
			ref = second;
			return 5;
		}
		ref[i++] ||= rhs();
		const result = (ref[0] &&= rhs());
	`);

	expect(output).toMatchSnapshot();
});

it("captures only the mutable key of a stable coalescing assignment target", () => {
	const output = createTestProject().compileSource(`
		const target: Record<string, boolean | undefined> = {};
		let key = "first";
		function rhs() {
			key = "second";
			return true;
		}
		target[key] ??= rhs();
	`);

	expect(output).toMatchSnapshot();
});

it("captures a for initializer key only when the assignment can rebind it", () => {
	const output = createTestProject().compileSource(`
		const target: Record<string, boolean | undefined> = {};
		for (let key = "a", first = (target[key] ??= true), second = (target[key] &&= ((key = "b"), false));;) {
			break;
		}
	`);

	expect(output).toMatchSnapshot();
});

it("keeps stable logical assignment targets inline", () => {
	const output = createTestProject().compileSource(`
		declare function rhs(): boolean;
		const stable = { enabled: true };
		stable.enabled &&= rhs();
		let ref: Record<string, boolean | undefined> = {};
		let key = "enabled";
		ref[key] ??= false;
		ref.enabled ||= true;
	`);

	expect(output).toMatchSnapshot();
});

it("keeps stable receivers inline throughout a logical assignment chain", () => {
	const output = createTestProject().compileSource(`
		const obj = { a: false, b: false, c: false };
		obj.a ||= obj.b ||= obj.c ||= true;
	`);

	expect(output).toMatchSnapshot();
});

import { createTestProject } from "./createTestProject";

// keep cases alphabetized to match Jest's snapshot ordering
it.each([
	[
		"class field and parameter initializers",
		`const values = [1, 2, 3];
		class Example {
			value = values.pop();
			constructor(readonly other = values.pop()) {}
		}
		print(new Example(10), new Example());`,
	],
	[
		"computed keys and arguments in optional calls",
		`declare const callbacks: Array<(value: number) => number> | undefined;
		let index = 0;
		let arg = 0;
		const result = callbacks?.[index++]?.(++arg);
		print(result);`,
	],
	[
		"computed method names in the enclosing scope and in a closure",
		`let key = 0;
		const methods = { async [++key]() {} };
		let other = 0;
		const factories = [() => ({ [++other]() {} })];
		const row = { [other]: factories[0]() };`,
	],
	[
		"computed object and Map keys that can change during value evaluation",
		`let key = 1;
		const saved = key;
		const scores = [1, 3];
		function step() { return key++; }
		const row = { [key]: scores.indexOf(step()) };
		const map = new Map([[0, 10], [key, step()], [4, 20]]);
		const stable = { [saved]: step(), [key]: key + 1 };
		const stableMap = new Map([[saved, step()], [key, key + 1]]);`,
	],
	[
		"conditional macro expansion inside an optional call",
		`declare const enabled: boolean;
		declare const values: Array<number> | undefined;
		const first = [1, 2];
		const second = [3, 4];
		const result = values?.map(() => enabled ? first.pop() : second.pop());
		print(result);`,
	],
	[
		"destructuring defaults before object rest",
		`const values = [1, 2, 3];
		function read({ value = values.pop(), ...rest }: { value?: number; other: number }) {
			return [value, rest.other];
		}
		print(read({ other: 4 }), read({ value: 5, other: 6 }));`,
	],
	[
		"else-if condition prerequisites",
		`const values = [1, 2, 3];
		function read(enabled: boolean) {
			if (enabled) {
				return 0;
			} else if (values.pop() === 3) {
				return values.pop();
			}
			return values.pop();
		}
		print(read(true), read(false));`,
	],
	[
		"for-of assignment targets with callback and literal keys",
		`let dest = [0];
		function write(slot: () => number, second: number[]) {
			for (dest[slot()] of [1, 2]) { dest = second; }
			for (dest[0] of [1, 2]) { dest = second; }
		}`,
	],
	[
		"for-of range bounds and assignment targets",
		`const bounds = [2];
		const dest = [0, 0];
		let index = 0;
		for (dest[index++] of $range(1, bounds.pop()!)) {}`,
	],
	[
		"loop condition and increment prerequisites with continue",
		`const values = [1, 2, 3];
		let checks = 0;
		let increments = 0;
		for (; (checks += 1) < 4 && values.pop() !== undefined; increments += 1) {
			if (checks === 2) { continue; }
			print(checks);
		}
		print(checks, increments);`,
	],
	[
		"primitive and object receiver comparisons before an increment",
		`let count = 0;
		function primitive(this: number, other: unknown) {
			print(this === other, count++);
		}
		function compare(this: object, other: object) {
			print(this, this === other, count++);
		}`,
	],
	[
		"statement comments and hoisted declarations",
		`const values = [1, 2, 3];
		// keep this comment before the hoist and temporary
		const read = [() => later, values.pop()];
		const later = 4;
		print(read, later);`,
	],
	[
		"statement prerequisites before namespace exports",
		`const values = [1, 2, 3];
		namespace Example {
			export const value = values.pop();
			export function read() { return values.pop(); }
		}
		print(Example.value, Example.read());`,
	],
	[
		"try return and throw prerequisites",
		`const values = [1, 2, 3, 4];
		function read(enabled: boolean) {
			try {
				if (enabled) { return $tuple(values.pop(), values.pop()); }
				throw values.pop();
			} catch (error) {
				return $tuple(error, values.pop());
			}
		}
		print(read(true));
		print(read(false));`,
	],
])("preserves prerequisites for %s", (name, source) => {
	const project = createTestProject();
	const output = project.compileSource(source);

	expect(output).toMatchSnapshot();
});

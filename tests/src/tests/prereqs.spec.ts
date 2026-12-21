import defaultValue from "../helpers/util/prereqs/defaultValue";
import exportedValue = require("../helpers/util/prereqs/exportedValue");

export = () => {
	it("should evaluate module export prerequisites before importing their values", () => {
		expect(defaultValue).to.equal(3);
		expect(exportedValue.value).to.equal(2);
	});

	it("should apply optimized assignment defaults after evaluating the tuple", () => {
		const values = [1, 2, 3];
		const target = { value: 0 };
		const array = [0];
		let nested = 0;
		let property = 0;
		function read(): LuaTuple<[number?, Array<number>?, { value: number }?]> {
			return $tuple(undefined, undefined, undefined);
		}

		[target.value = values.pop()!, [nested] = [values.pop()!], { value: property } = { value: values.pop()! }] =
			read();
		expect(target.value).to.equal(3);
		expect(nested).to.equal(2);
		expect(property).to.equal(1);
		expect(values.size()).to.equal(0);

		[array[0] = 10] = [undefined];
		expect(array[0]).to.equal(10);
	});

	it("should apply optimized binding defaults after omitted tuple values", () => {
		const values = [1, 2, 3];
		function read(): LuaTuple<[number, number?, Array<number>?, { value: number }?]> {
			return $tuple(10, undefined, undefined, undefined);
		}

		const [, a = values.pop()!, [b] = [values.pop()!], { value: c } = { value: values.pop()! }] = read();
		expect(a).to.equal(3);
		expect(b).to.equal(2);
		expect(c).to.equal(1);
		expect(values.size()).to.equal(0);
	});

	it("should read the current for-of receiver before each key callback", () => {
		const first = [0];
		const second = [0];
		let dest = first;
		function slot() {
			dest = second;
			return 0;
		}

		for (dest[slot()] of [1, 2]) {
		}
		expect(first[0]).to.equal(1);
		expect(second[0]).to.equal(2);
	});

	it("should evaluate for-of targets only for yielded values", () => {
		const writes = [0, 0];
		const events = new Array<string>();
		function target() {
			events.push("target");
			return writes;
		}
		function* values() {
			events.push("start");
			yield 5;
			yield 6;
		}

		let index = 0;
		for (target()[index++] of new Array<number>()) {
		}
		for (target()[index++] of values()) {
		}
		expect(events.join(",")).to.equal("start,target,target");
		expect(index).to.equal(2);
		expect(writes.join(",")).to.equal("5,6");
	});

	it("should initialize the tuple iterator once before evaluating assignment targets", () => {
		let calls = 0;
		const iterator = (() => {
			if (++calls <= 2) {
				return $tuple(calls, calls * 10);
			}
			return $tuple();
		}) as IterableFunction<LuaTuple<[number, number]>>;
		const iterators = [iterator];
		const rows = new Array<readonly [number, number]>();
		let index = 0;

		for (rows[index++] of iterators.pop()!) {
		}
		expect(iterators.size()).to.equal(0);
		expect(index).to.equal(2);
		expect(rows[0][1]).to.equal(10);
		expect(rows[1][1]).to.equal(20);
	});

	it("should assign inline iterator targets without defaults", () => {
		let calls = 0;
		const iterator = (() => {
			calls += 1;
			if (calls === 1) {
				return $tuple(1, [2], { value: 3 });
			}
			return $tuple();
		}) as IterableFunction<LuaTuple<[number, Array<number>, { value: number }]>>;
		const target = { value: 0 };
		let a = 0;
		let b = 0;
		for ([target.value, [a], { value: b }] of iterator) {
			expect(target.value).to.equal(1);
			expect(a).to.equal(2);
			expect(b).to.equal(3);
		}
		expect(calls).to.equal(2);
	});

	it("should preserve single-value iterator and anonymous tuple iterator prerequisites", () => {
		let calls = 0;
		const iterator = (() => {
			calls += 1;
			return calls <= 2 ? calls : undefined;
		}) as IterableFunction<number>;
		const seen = new Array<number>();
		for (const value of iterator) {
			seen.push(value);
		}
		expect(seen.join(",")).to.equal("1,2");
		expect(calls).to.equal(3);

		let tupleCalls = 0;
		for (const tuple of ((): LuaTuple<Array<number>> => {
			tupleCalls += 1;
			if (tupleCalls === 1) {
				return $tuple(4, 5);
			}
			return $tuple();
		}) as IterableFunction<LuaTuple<Array<number>>>) {
			expect(tuple.join(",")).to.equal("4,5");
		}
		expect(tupleCalls).to.equal(2);
	});

	it("should repeat while prerequisites and support a for loop without a condition", () => {
		const values = [1, 2, 3];
		let iterations = 0;
		while (values.pop() !== undefined) {
			iterations += 1;
		}
		expect(iterations).to.equal(3);
		expect(values.size()).to.equal(0);

		let increments = 0;
		for (;; increments += 1) {
			if (increments === 2) {
				break;
			}
		}
		expect(increments).to.equal(2);
	});

	it("should evaluate omitted set and generator bindings", () => {
		const set = new Set([10]);
		const [,] = set;
		expect(set.has(10)).to.equal(true);
		expect(set.size()).to.equal(1);

		let calls = 0;
		function* numbers() {
			calls += 1;
			yield 1;
			calls += 1;
			yield 2;
		}
		const [, second] = numbers();
		expect(second).to.equal(2);
		expect(calls).to.equal(2);
	});

	it("should preserve mixed enum members and clear macro prerequisites", () => {
		enum Mixed {
			Text = "text",
			Number = 1,
		}
		expect(Mixed.Text).to.equal("text");
		expect(Mixed.Number).to.equal(1);
		expect(Mixed[1]).to.equal("Number");

		const values = [1, 2];
		values.clear();
		expect(values.size()).to.equal(0);
		expect(values.clear()).to.equal(undefined);
	});

	it("should pass self to optional super method calls", () => {
		class Base {
			constructor(readonly value: number) {}
			read(extra: number) {
				return this.value + extra;
			}
		}
		class Derived extends Base {
			read(extra: number) {
				return super.read?.(extra) ?? 0;
			}
		}
		expect(new Derived(10).read(2)).to.equal(12);
	});

	it("should keep else-if and return prerequisites conditional", () => {
		const values = [1, 2, 3];
		function read(enabled: boolean) {
			if (enabled) {
				return 0;
			} else if (values.pop() === 3) {
				return values.pop();
			}
			return values.pop();
		}

		expect(read(true)).to.equal(0);
		expect(values.join(",")).to.equal("1,2,3");
		expect(read(false)).to.equal(2);
		expect(values.join(",")).to.equal("1");
		expect(read(false)).to.equal(undefined);
		expect(values.size()).to.equal(0);
	});

	it("should evaluate tuple return and throw prerequisites before finally", () => {
		const values = [1, 2, 3, 4];
		const failure = { message: "failed" };
		const failures = [failure];
		const remaining = new Array<number>();
		function read(enabled: boolean) {
			try {
				if (enabled) {
					return $tuple(values.pop(), values.pop());
				}
				throw failures.pop();
			} catch (error) {
				expect(error).to.equal(failure);
				return $tuple(0, values.pop());
			} finally {
				remaining.push(values.size());
			}
		}

		const first = read(true);
		expect(first[0]).to.equal(4);
		expect(first[1]).to.equal(3);
		expect(failures.size()).to.equal(1);
		const second = read(false);
		expect(second[0]).to.equal(0);
		expect(second[1]).to.equal(2);
		expect(failures.size()).to.equal(0);
		expect(remaining.join(",")).to.equal("2,1");
		expect(values.join(",")).to.equal("1");
	});

	it("should isolate prerequisites in discarded conditional branches", () => {
		const values = [1, 2, 3, 4];
		function discard(enabled: boolean) {
			enabled ? values.pop() : values.shift();
		}

		discard(true);
		expect(values.join(",")).to.equal("1,2,3");
		discard(false);
		expect(values.join(",")).to.equal("2,3");
	});

	it("should evaluate for initializer prerequisites once before the condition", () => {
		const values = [1, 3];
		let index = 0;
		const seen = new Array<number>();
		for (index = values.pop()!; index > 0; index--) {
			expect(values.size()).to.equal(1);
			seen.push(index);
		}

		expect(seen.join(",")).to.equal("3,2,1");
		expect(index).to.equal(0);
		expect(values[0]).to.equal(1);
	});

	it("should evaluate field and parameter prerequisites only during construction", () => {
		const values = [1, 2, 3];
		class Example {
			value = values.pop();
			constructor(readonly other = values.pop()) {}
		}

		expect(values.size()).to.equal(3);
		const first = new Example(10);
		expect(first.other).to.equal(10);
		expect(first.value).to.equal(3);
		const second = new Example();
		expect(second.other).to.equal(2);
		expect(second.value).to.equal(1);
		expect(values.size()).to.equal(0);
	});

	it("should isolate optional calls, macro callbacks, and conditional branches", () => {
		const first = [1, 2];
		const second = [3, 4];
		function run(values: Array<number> | undefined, enabled: boolean) {
			return values?.map(() => (enabled ? first.pop() : second.pop()));
		}

		expect(run(undefined, true)).to.equal(undefined);
		expect(first.size()).to.equal(2);
		expect(second.size()).to.equal(2);
		const a = run([0, 0], true)!;
		expect(a[0]).to.equal(2);
		expect(a[1]).to.equal(1);
		expect(second.size()).to.equal(2);
		const b = run([0, 0], false)!;
		expect(b[0]).to.equal(4);
		expect(b[1]).to.equal(3);
	});

	it("should isolate destructuring defaults from object rest prerequisites", () => {
		const values = [1, 2, 3];
		function read({ value = values.pop(), ...rest }: { value?: number; other: number }) {
			return [value, rest.other];
		}

		const first = read({ other: 4 });
		expect(first[0]).to.equal(3);
		expect(first[1]).to.equal(4);
		const second = read({ value: 5, other: 6 });
		expect(second[0]).to.equal(5);
		expect(second[1]).to.equal(6);
		expect(values.size()).to.equal(2);
	});

	it("should repeat loop prerequisites in order across continue", () => {
		const values = [1, 2, 3];
		const seen = new Array<number>();
		let checks = 0;
		let increments = 0;
		for (; (checks += 1) < 4 && values.pop() !== undefined; increments += 1) {
			if (checks === 2) {
				continue;
			}
			seen.push(checks);
		}

		expect(checks).to.equal(4);
		expect(increments).to.equal(3);
		expect(values.size()).to.equal(0);
		expect(seen.size()).to.equal(2);
		expect(seen[0]).to.equal(1);
		expect(seen[1]).to.equal(3);
	});

	it("should evaluate nested assignment defaults in source order", () => {
		const values = [1, 2, 3, 4];
		let a = 0;
		let b = 0;
		const array: [Array<number>?, { value: number }?] = [];
		[[a] = [values.pop()!], { value: b } = { value: values.pop()! }] = array;
		expect(a).to.equal(4);
		expect(b).to.equal(3);

		const object: { array?: Array<number>; object?: { value: number } } = {};
		({ array: [a] = [values.pop()!], object: { value: b } = { value: values.pop()! } } = object);
		expect(a).to.equal(2);
		expect(b).to.equal(1);
		expect(values.size()).to.equal(0);
	});

	it("should isolate nested binding and rest parameter defaults", () => {
		const values = [1, 2, 3, 4, 5, 6];
		function readArray([[a] = [values.pop()!], { value: b } = { value: values.pop()! }]: [
			Array<number>?,
			{ value: number }?,
		]) {
			return a + b;
		}
		function readObject({ array: [a] = [values.pop()!] }: { array?: Array<number> }) {
			return a;
		}
		function readRest(
			...[a = values.pop()!, [b] = [values.pop()!], { value: c } = { value: values.pop()! }]: [
				number?,
				Array<number>?,
				{ value: number }?,
			]
		) {
			return a + b + c;
		}

		expect(readArray([])).to.equal(11);
		expect(readObject({})).to.equal(4);
		expect(readRest()).to.equal(6);
		expect(values.size()).to.equal(0);
		expect(readArray([[10], { value: 20 }])).to.equal(30);
		expect(readObject({ array: [30] })).to.equal(30);
		expect(readRest(10, [20], { value: 30 })).to.equal(60);
	});

	it("should keep generator assignment prerequisites inside each iteration", () => {
		const values = [1, 2, 3, 4];
		function* arrays(): Generator<[number?]> {
			yield [];
			yield [10];
			yield [];
		}
		function* objects(): Generator<{ value?: number }> {
			yield {};
			yield { value: 20 };
			yield {};
		}
		let value = 0;
		const seen = new Array<number>();
		for ([value = values.pop()!] of arrays()) {
			seen.push(value);
		}
		for ({ value = values.pop()! } of objects()) {
			seen.push(value);
		}

		expect(seen.join(",")).to.equal("4,10,3,2,20,1");
		expect(values.size()).to.equal(0);
	});

	it("should keep array assignment prerequisites inside each iteration", () => {
		const values = [1, 2, 3, 4];
		const arrays: Array<[number?]> = [[], [10], []];
		const objects: Array<{ value?: number }> = [{}, { value: 20 }, {}];
		let value = 0;
		const seen = new Array<number>();
		for ([value = values.pop()!] of arrays) {
			seen.push(value);
		}
		for ({ value = values.pop()! } of objects) {
			seen.push(value);
		}

		expect(seen.join(",")).to.equal("4,10,3,2,20,1");
		expect(values.size()).to.equal(0);
	});

	it("should apply for-of binding defaults before nested destructuring", () => {
		let calls = 0;
		const iterator = (() => {
			calls++;
			if (calls === 1) {
				return $tuple(1, undefined, undefined);
			}
			if (calls === 2) {
				return $tuple(2, [3], { value: 4 });
			}
			return $tuple();
		}) as IterableFunction<LuaTuple<[number, number[]?, { value: number }?]>>;

		let defaults = 0;
		const seen = new Array<number>();
		for (const [, [a] = [++defaults], { value: b } = { value: ++defaults }] of iterator) {
			seen.push(a, b);
		}

		expect(seen.join(",")).to.equal("1,2,3,4");
		expect(defaults).to.equal(2);
	});

	it("should capture nested bindings in a fresh local for each iteration", () => {
		let calls = 0;
		const iterator = (() => {
			if (++calls <= 2) {
				return $tuple(calls, undefined);
			}
			return $tuple();
		}) as IterableFunction<LuaTuple<[number, { value: number; read: () => number }?]>>;

		const reads = new Array<() => number>();
		for (const [key, { value, read } = { value: key, read: (): number => value }] of iterator) {
			reads.push(read);
		}

		expect(reads[0]()).to.equal(1);
		expect(reads[1]()).to.equal(2);
	});

	it("should read the previous value in a for-of assignment default", () => {
		let value: string | number = "old";
		for ([, value = `${value}!`] of string.gmatch("a", "(.)")) {}
		expect(value).to.equal("old!");
	});

	it("should resolve the for-of destination once before a default can change it", () => {
		const first: Array<string | number> = ["old"];
		const second: Array<string | number> = ["unchanged", "other"];
		let target = first;
		let index = 0;
		let defaults = 0;
		function fallback() {
			defaults++;
			target = second;
			return index;
		}

		for ([, target[index++] = fallback()] of string.gmatch("a", "(.)")) {}
		for ([, target[index++] = fallback()] of string.gmatch("bc", "(.)(.)")) {}

		expect(first[0]).to.equal(1);
		expect(second.join(",")).to.equal("unchanged,c");
		expect(index).to.equal(2);
		expect(defaults).to.equal(1);
	});

	it("should isolate inline iterator assignment defaults", () => {
		const values = [1, 2, 3];
		let count = 0;
		const iterator = (() => {
			count += 1;
			if (count <= 2) {
				return $tuple(count, undefined, undefined, undefined);
			}
			return $tuple();
		}) as IterableFunction<LuaTuple<[number, number?, Array<number>?, { value: number }?]>>;
		let a = 0;
		let b = 0;
		let c = 0;
		for ([
			,
			a = values.pop() ?? 10,
			[b] = [values.pop() ?? 20],
			{ value: c } = { value: values.pop() ?? 30 },
		] of iterator) {
			if (count === 1) {
				expect(a).to.equal(3);
				expect(b).to.equal(2);
				expect(c).to.equal(1);
			} else {
				expect(a).to.equal(10);
				expect(b).to.equal(20);
				expect(c).to.equal(30);
			}
		}

		expect(count).to.equal(3);
		expect(values.size()).to.equal(0);
	});

	it("should preserve omitted iterable reads and discarded results", () => {
		let calls = 0;
		const iterator = (() => ++calls) as IterableFunction<number>;
		const [, second] = iterator;
		expect(second).to.equal(2);
		expect(calls).to.equal(2);

		const tupleIterator = (() => $tuple(++calls, 10)) as IterableFunction<LuaTuple<[number, number]>>;
		const [, [fourth, value]] = tupleIterator;
		expect(fourth).to.equal(4);
		expect(value).to.equal(10);
		expect(calls).to.equal(4);

		const [, character] = "abc";
		expect(character).to.equal("b");
		const values = [1, 2];
		expect(void values.pop()).to.equal(undefined);
		expect(values.size()).to.equal(1);
	});

	it("should assign generator and map values before the loop body", () => {
		function* numbers() {
			yield 1;
			yield 2;
		}
		let value = 0;
		const seen = new Array<number>();
		for (value of numbers()) {
			seen.push(value);
		}
		expect(seen.join(",")).to.equal("1,2");

		let entry: [string, number] = ["", 0];
		for (entry of new Map([["key", 10]])) {
			expect(entry[0]).to.equal("key");
			expect(entry[1]).to.equal(10);
		}
		expect(entry[0]).to.equal("key");
		expect(entry[1]).to.equal(10);
	});
};

type Pair = LuaTuple<[number, number]>;

function pair(): Pair {
	return $tuple(7, 8);
}

export = () => {
	it("should use the public return type for the same lookup", () => {
		const p = pair();
		const entries = new Map([[1, p]]);
		function plain(): [number, number] {
			return entries.get(1)!;
		}
		function multiple(): Pair {
			return entries.get(1)!;
		}
		function maybe(key: number): Pair | undefined {
			if (key === 1) {
				return multiple();
			}
		}

		expect(plain()).to.equal(p);
		expect(plain()[1]).to.equal(8);
		const [a, b] = multiple();
		expect(a).to.equal(7);
		expect(b).to.equal(8);
		expect(maybe(1)?.[1]).to.equal(8);
		expect(maybe(2)).to.equal(undefined);
	});

	it("should unpack fixed-length tuples across nil slots", () => {
		type Row = LuaTuple<[undefined, number, undefined, number, undefined]>;
		const row = [undefined, 7, undefined, 8, undefined] as Row;
		function read(): Row {
			return row;
		}
		function keep<T>(v: T): T {
			return v;
		}
		const alias: (value: Row) => Row = value => keep(value);
		const [, a, , b] = read();
		expect(a).to.equal(7);
		expect(b).to.equal(8);
		expect(alias(row)[3]).to.equal(8);
	});

	it("should preserve compatible callbacks and convert explicit functions", () => {
		function run<T>(fn: () => T): T {
			const result = fn();
			return result;
		}
		function collect(fn: () => Pair) {
			return [1].map(() => fn())[0][1];
		}
		expect(collect(pair)).to.equal(8);
		const samePair: () => Pair = pair;
		expect(samePair).to.equal(pair);
		// prettier-ignore
		expect([1].map((() => pair()))[0][1]).to.equal(8);
		const same = pair satisfies () => Pair | undefined;
		expect(same).to.equal(pair);
		expect(same()[1]).to.equal(8);
		expect([1].mapFiltered(() => pair())[0][1]).to.equal(8);
		const stored: () => [number, number] = () => pair();
		const args = [stored, stored()] as const;
		expect([1, 2].reduce(...args)[1]).to.equal(8);
		expect([1].map(() => run(() => pair()))[0][1]).to.equal(8);
		expect(run(() => pair())[1]).to.equal(8);
		const ignored: () => void = pair;
		expect(ignored).to.equal(pair);

		const [integer, fraction] = [7.5].map(n => math.modf(n))[0];
		expect(integer).to.equal(7);
		expect(fraction).to.equal(0.5);
		// prettier-ignore
		expect((math.modf(7.5))[1]).to.equal(0.5);
	});

	it("should match spread callbacks to their parameter positions", () => {
		function run<T>(n: number, fn: (n: number) => T): T {
			return fn(n);
		}
		function multiple(read: () => Pair) {
			return read()[1];
		}

		const stored: () => [number, number] = () => pair();
		const args = [stored] as const;
		expect(run(1, ...args)[1]).to.equal(8);
		expect([1].map(...args)[0][1]).to.equal(8);
		expect(multiple(...([pair] as const))).to.equal(8);
	});

	it("should respect the exposed type of inline callbacks", () => {
		const plain = (() => pair()) as () => [number, number];
		const box = { read: () => pair() } satisfies { read: () => [number, number] };
		expect(plain()[1]).to.equal(8);
		expect(box.read()[1]).to.equal(8);
		const readers = [() => pair()] satisfies Array<() => [number, number]>;
		expect(readers[0]()[1]).to.equal(8);
		const old = { read: plain };
		const changed: { read: () => Pair } = { ...old, read: pair };
		expect(changed.read).to.equal(pair);
		expect(changed.read()[1]).to.equal(8);
	});

	it("should preserve inferred callback returns inside nested literals with satisfies", () => {
		type Read<T> = () => T;
		interface Box<T> {
			read(): T;
		}
		const nested = [[() => pair()]] satisfies Array<Array<Read<Pair>>>;
		const box = {
			inner: {
				read() {
					return pair();
				},
			},
		} satisfies { inner: Box<Pair> };
		function choose(flag: boolean) {
			const readers = (flag ? [() => pair()] : [() => pair()]) satisfies Array<Read<Pair>>;
			return readers[0]()[1];
		}

		expect(nested[0][0]()[1]).to.equal(8);
		expect(box.inner.read()[1]).to.equal(8);
		expect(choose(true)).to.equal(8);
	});

	it("should preserve a callback captured by an explicit conversion", () => {
		let fn = pair;
		const original = fn;
		const stored: () => [number, number] = () => original();
		fn = () => $tuple(9, 10);
		expect(stored()[1]).to.equal(8);
		expect(fn()[1]).to.equal(10);
	});

	it("should handle both branches of a conditional callback", () => {
		function capture<T>(v: T) {
			return () => v;
		}
		const stored = capture(pair());
		function second(raw: boolean) {
			const read: () => Pair = raw ? pair : () => stored();
			return read()[1];
		}
		expect(second(true)).to.equal(8);
		expect(second(false)).to.equal(8);

		function mapped(raw: boolean) {
			return [1].map(raw ? () => pair() : stored)[0][1];
		}
		expect(mapped(true)).to.equal(8);
		expect(mapped(false)).to.equal(8);

		function secondPair(): Pair {
			return $tuple(9, 10);
		}
		function named(raw: boolean) {
			const read = raw ? pair : secondPair;
			return [1].map(() => read())[0][1];
		}
		expect(named(true)).to.equal(8);
		expect(named(false)).to.equal(10);
	});

	it("should accept compatible callback fields and inline objects", () => {
		function get<T>(box: { value: T; callback: () => T }): T {
			return box.callback();
		}
		const p = pair();
		expect(get({ value: p, callback: () => pair() })[1]).to.equal(8);
		function capture<T>(value: T) {
			return () => value;
		}
		const box = { value: p, callback: capture(p) };
		expect(get(box)).to.equal(p);

		const callbacks = new Array<() => Pair>();
		callbacks.push(() => box.callback());
		expect(callbacks[0]()[1]).to.equal(8);
		const byKey = new Map<number, () => Pair>();
		byKey.set(1, pair);
		expect(byKey.get(1)).to.equal(pair);
		byKey.set(2, () => box.callback());
		expect(byKey.get(2)!()[1]).to.equal(8);
	});

	it("should use the contextual return convention for object methods", () => {
		interface Box<T> {
			read(): T;
		}
		const generic: Box<Pair> = {
			read() {
				return pair();
			},
		};
		const concrete = {
			read() {
				return pair();
			},
		} satisfies Box<Pair>;

		expect(generic.read()[1]).to.equal(8);
		expect(concrete.read()[1]).to.equal(8);
	});

	it("should accept explicit conversions and compatible stored callbacks", () => {
		function read(): Pair;
		function read(key: number): Pair;
		function read(key?: number): Pair {
			return pair();
		}
		function first<T>(callbacks: ReadonlyArray<() => T>): T {
			return callbacks[0]();
		}
		function get<T>(box: { read: () => T }): T {
			return box.read();
		}
		function overloaded<T>(fn: { (): T; (key: number): T }): T {
			return fn();
		}
		const callbacks: Array<() => [number, number]> = [() => read()];
		const stored: Record<string, () => [number, number]> = { read: () => pair() };
		const record: Readonly<Record<string, () => [number, number]>> = stored;

		expect(read(1)[1]).to.equal(8);
		expect(first(callbacks)[1]).to.equal(8);
		expect(first([() => read()])[1]).to.equal(8);
		expect(overloaded(() => read())[1]).to.equal(8);
		expect(get({ ...record, read: () => read() })[1]).to.equal(8);
		expect(record.read()[1]).to.equal(8);
	});

	it("should preserve compatible callbacks through intersections and matching union members", () => {
		function get<T>(box: { kind: "raw"; read: () => Pair } | { kind: "generic"; read: () => T }): T {
			if (box.kind === "raw") {
				throw "expected a generic reader";
			}
			return box.read();
		}
		const read: () => [number, number] = () => pair();
		const box: { kind: "generic" } & { read: typeof read } = { kind: "generic", read };

		expect(box.read).to.equal(read);
		expect(get(box)[1]).to.equal(8);
	});

	it("should compare fixed tuple callbacks by position", () => {
		type Read<T> = () => T;
		function second<T>(readers: [() => Pair, Read<T>]): T {
			return readers[1]();
		}
		const readers: [() => Pair, Read<Pair>] = [pair, () => pair()];
		expect(second(readers)[1]).to.equal(8);
	});

	it("should stop comparing recursive types without skipping sibling callbacks", () => {
		interface Source<T> {
			self?: Source<T>;
			next?: Source<T[]>;
			value: T;
			read(): Pair;
		}
		interface Target<T> {
			self?: Target<T>;
			next?: Target<T[]>;
			value: T;
			read(): Pair;
		}
		const source: Source<number> = {
			value: 7,
			read() {
				return pair();
			},
		};
		const target: Target<number> = source;
		expect(target.read()[1]).to.equal(8);
	});
};

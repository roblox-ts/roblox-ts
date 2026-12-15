export = () => {
	it("should index all returns of a parenthesized call", () => {
		function pair(): LuaTuple<[number, number]> {
			return $tuple(7, 8);
		}

		let i = 0;
		// prettier-ignore
		const first = (pair())[i++];
		// prettier-ignore
		const second = ((pair()))[i++];
		expect(first).to.equal(7);
		expect(second).to.equal(8);
		expect(i).to.equal(2);
	});

	it("should evaluate a tuple call before its index", () => {
		let trace = "";
		function pair(): LuaTuple<[number, number]> {
			trace += "p";
			return $tuple(7, 8);
		}
		function key() {
			trace += "k";
			return 1;
		}

		// prettier-ignore
		const value = (pair())[key()];
		expect(value).to.equal(8);
		expect(trace).to.equal("pk");
	});

	it("should select tuple returns inside an optional call", () => {
		function read(callback: (() => LuaTuple<[number, number]>) | undefined) {
			return callback?.()[1];
		}

		expect(read(() => $tuple(7, 8))).to.equal(8);
		expect(read(undefined)).to.equal(undefined);
	});

	it("should preserve the existing calling convention for narrowed nullable tuples", () => {
		type Pair = LuaTuple<[number, number]>;
		function pair(): Pair | undefined {
			return $tuple(7, 8);
		}
		function stored(value: Pair, enabled: boolean): Pair | undefined {
			return enabled ? value : undefined;
		}

		expect(pair()![1]).to.equal(8);
		// prettier-ignore
		expect((stored([7, 8] as Pair, true)!)[1]).to.equal(8);
	});

	it("should run the tuple call before the index update", () => {
		let i = 0;
		function pair(index: number): LuaTuple<[number, number]> {
			i = index;
			return $tuple(7, 8);
		}

		// prettier-ignore
		const first = (pair(0))[i++];
		expect(first).to.equal(7);
		expect(i).to.equal(1);

		i = 0;
		const second = (pair(1) as [number, number])[i++];
		expect(second).to.equal(8);
		expect(i).to.equal(2);
	});

	it("should use the call's return convention through type assertions", () => {
		function array(): [number, number] {
			return [7, 8];
		}
		function pair(): LuaTuple<[number, number]> {
			return $tuple(7, 8);
		}

		expect((array() as LuaTuple<[number, number]>)[1]).to.equal(8);
		expect((pair() as [number, number])[1]).to.equal(8);
	});

	it("should index stored tuples returned through generic parameters", () => {
		function pair(): LuaTuple<[number, number]> {
			return $tuple(7, 8);
		}
		function keep<T>(value: T): T {
			return value;
		}
		function unwrap<T>(obj: { value: T }): T {
			return obj.value;
		}
		function prop<T, K extends keyof T>(obj: T, key: K): T[K] {
			return obj[key];
		}

		// prettier-ignore
		expect((keep(pair()))[1]).to.equal(8);
		expect(keep(pair())[0]).to.equal(7);

		const box = { value: pair() };
		// prettier-ignore
		expect((unwrap(box))[1]).to.equal(8);
		// prettier-ignore
		expect((prop(box, "value"))[1]).to.equal(8);
	});

	it("should preserve tuple indexing when a generic can return a value or invoke a callback", () => {
		function pair(): LuaTuple<[number, number]> {
			return $tuple(7, 8);
		}
		function forward<T>(_value: T, callback: () => T): T {
			return callback();
		}
		function fallback<T>(value: T, _callback: () => T): T {
			return value;
		}
		function unwrap<T>(box: { value: T }, _callback: () => T): T {
			return box.value;
		}

		expect(forward(pair(), pair)[1]).to.equal(8);
		// prettier-ignore
		expect((fallback(pair(), pair))[1]).to.equal(8);
		// prettier-ignore
		expect((unwrap({ value: pair() }, pair))[1]).to.equal(8);
	});

	it("should index stored tuples returned by a generic class or closure", () => {
		class Box<T> {
			constructor(private readonly value: T) {}

			get() {
				return this.value;
			}
		}
		function capture<T>(value: T): () => T {
			return () => value;
		}

		const pair = [7, 8] as LuaTuple<[number, number]>;
		expect(new Box(pair).get()[1]).to.equal(8);
		// prettier-ignore
		expect((capture(pair)())[1]).to.equal(8);
	});

	it("should select multiple returns through tuple constraints and callbacks", () => {
		type Pair = LuaTuple<[number, number]>;
		type Callback<T> = (value: T) => T;
		function constrained<T extends Pair>(value: T): T {
			return value;
		}
		function invoke<T>(callback: () => T) {
			return callback();
		}

		const pair = [7, 8] as Pair;
		const specialized: Callback<Pair> = value => value;
		expect(constrained(pair)[1]).to.equal(8);
		expect(specialized(pair)[1]).to.equal(8);
		expect(invoke(() => pair)[1]).to.equal(8);
		// prettier-ignore
		expect((invoke(() => pair))[1]).to.equal(8);
	});

	it("distinguishes stored and forwarded tuples with identical callback types", () => {
		type Pair = LuaTuple<[number, number]>;
		type Reader<T> = () => T;
		interface Callable<T> {
			(): T;
		}
		function pair(): Pair {
			return $tuple(7, 8);
		}
		function capture<T>(value: T): Reader<T> {
			return () => value;
		}
		function store<T>(value: T): Callable<T> {
			return () => value;
		}
		function forward<T>(fn: () => T): () => T {
			return () => fn();
		}

		const stored = capture(pair());
		const forwarded = forward(pair);
		expect(stored()[1]).to.equal(8);
		expect(forwarded()[1]).to.equal(8);
		// prettier-ignore
		expect((capture(pair())())[1]).to.equal(8);
		// prettier-ignore
		expect((store(pair())())[1]).to.equal(8);
		expect(forward(pair)()[1]).to.equal(8);
	});

	it("preserves forwarded returns of generic methods", () => {
		class Lazy<T> {
			constructor(private readonly read: () => T) {}

			get(): T {
				return this.read();
			}
		}

		const lazy = new Lazy(() => $tuple(7, 8));
		expect(lazy.get()[1]).to.equal(8);
	});

	it("distinguishes a stored pair from a table followed by a nil result", () => {
		function forward<T>(fn: () => T) {
			return fn();
		}
		function pair(): LuaTuple<[number[], undefined]> {
			return $tuple([7], undefined);
		}

		expect(forward(pair)[0][0]).to.equal(7);
	});
};

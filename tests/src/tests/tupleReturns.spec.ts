export = () => {
	type Row = [number, number];
	type Pair = LuaTuple<Row>;

	function pair(): Pair {
		return $tuple(7, 8);
	}

	it("should store one table in generic functions and callbacks", () => {
		function capture<T>(value: T) {
			return () => value;
		}
		function run<T>(fn: () => T) {
			const value = fn();
			return value;
		}
		function toRow(): Row {
			return pair();
		}

		const row: Row = pair();
		expect(capture(row)() === row).to.equal(true);
		expect(capture<Row>(pair())()[1]).to.equal(8);
		expect(run(toRow)[1]).to.equal(8);
		expect([1].map(toRow)[0][1]).to.equal(8);
		expect([1].mapFiltered((): Row => pair())[0][1]).to.equal(8);
		expect([1].reduce<Row>(() => toRow(), row)[1]).to.equal(8);
	});

	it("should preserve multiple returns from constructors", () => {
		const C = { new: (n: number): Pair => $tuple(n / 10, n) } as unknown as new (n: number) => Pair;
		function forward(): Pair {
			return new C(25);
		}

		let [a, b] = new C(25);
		expect(a).to.equal(2.5);
		expect(b).to.equal(25);

		[a, b] = new C(35);
		expect(a).to.equal(3.5);
		expect(b).to.equal(35);

		const stored = new C(45);
		expect(stored[0]).to.equal(4.5);
		expect(stored[1]).to.equal(45);
		expect(new C(55)[1]).to.equal(55);
		expect(select("#", ...new C(65))).to.equal(2);
		expect(select("#", ...forward())).to.equal(2);
	});

	it("should allow an optional generic constructor specialized with a stored tuple", () => {
		class Box<T> {
			constructor(private value: T) {}
			read() {
				return this.value;
			}
		}
		function load(): typeof Box | undefined {
			return Box;
		}

		const C: (new (value: Row) => { read(): Row }) | undefined = load();
		assert(C);
		expect(new C(pair()).read()[1]).to.equal(8);
	});

	it("should preserve generic lookups stored as data", () => {
		function box<T, K extends keyof T>(value: T, key: K) {
			return { item: value[key] };
		}
		const stored = pair();
		const result = box({ first: stored }, "first");
		expect(result.item === stored).to.equal(true);
		expect(result.item[1]).to.equal(8);
	});

	it("should initialize maps from literal and computed pairs", () => {
		const values = new Map([pair(), [9, 10]]);
		// prettier-ignore
		const computed = new Map<number, number>([(pair())]);
		expect(values.get(7)).to.equal(8);
		expect(values.get(9)).to.equal(10);
		expect(computed.get(7)).to.equal(8);
	});

	it("should preserve a concrete callback signature and bounded forwarding", () => {
		type Read<T> = () => T;

		function forward<T extends unknown[]>(fn: () => LuaTuple<T>): LuaTuple<T> {
			return fn();
		}
		function call<T extends Read<Pair>>(fn: T) {
			return fn()[1];
		}
		function read(value: number): Pair;
		function read(value: string): Pair;
		function read(value: false): never;
		function read(_value: number | string | false): Pair {
			if (_value === false) {
				error("bad");
			}
			return pair();
		}

		const fn: Read<Pair> = pair;
		const checked = pair satisfies () => Pair;
		const api = { read: pair } satisfies { read: () => Pair };
		expect(checked()[1]).to.equal(8);
		expect(api.read()[1]).to.equal(8);
		const callbacks = [pair, (): Row => pair()] as const;
		expect(callbacks[0]()[1]).to.equal(8);
		expect(callbacks[1]()[1]).to.equal(8);
		expect(call(fn)).to.equal(8);
		expect(forward(fn)[1]).to.equal(8);
		expect(coroutine.wrap(pair)()[1]).to.equal(8);
		expect(read(1)[1]).to.equal(8);
		expect(read("a")[1]).to.equal(8);
		const [ok, a, b] = pcall(fn);
		expect(ok).to.equal(true);
		expect(a).to.equal(7);
		expect(b).to.equal(8);
	});

	it("should preserve the return count of a named LuaTuple union through generic calls", () => {
		type Maybe = LuaTuple<[] | Row>;
		function read(): Maybe {
			return $tuple(7, 8);
		}
		function empty(): Maybe {
			return $tuple();
		}
		function forward<T extends unknown[]>(fn: () => LuaTuple<T>): LuaTuple<T> {
			return fn();
		}
		interface Named<T extends unknown[]> {
			(): LuaTuple<T>;
			label: string;
		}
		function invoke<T extends unknown[]>(fn: Named<T> | (() => LuaTuple<T>)) {
			return fn();
		}
		type Reader<X, T extends unknown[]> = (index: X) => LuaTuple<T>;
		function defer<T extends unknown[]>(fn: Reader<number, T> | undefined) {
			return () => fn!(1);
		}

		expect(select("#", ...pcall(read))).to.equal(3);
		expect(select("#", ...xpcall(read, () => "error"))).to.equal(3);
		expect(select("#", ...forward(read))).to.equal(2);
		expect(select("#", ...invoke(read))).to.equal(2);
		expect(select("#", ...defer(empty)())).to.equal(0);
	});

	it("should distinguish forwarding a callback from returning a stored row in a spread", () => {
		type Rows = [] | Row;
		function read(): LuaTuple<Rows> {
			return pair();
		}
		function forward<T extends number[]>(
			fn: () => LuaTuple<T>,
		): LuaTuple<[...(T extends number[] ? [() => LuaTuple<T>] : never)]>;
		function forward<T extends number[]>(fn: () => LuaTuple<T>) {
			return $tuple(() => fn());
		}
		function store<T extends number[]>(
			fn: () => LuaTuple<T>,
		): LuaTuple<[...(T extends number[] ? [() => T] : never)]>;
		function store<T extends number[]>(fn: () => LuaTuple<T>) {
			const row: T = fn();
			return $tuple(() => row);
		}

		expect(select("#", ...forward(read)[0]())).to.equal(2);
		expect(store<Rows>(read)[0]().size()).to.equal(2);
	});

	it("should allow a tuple callback with an unrelated receiver and constraint", () => {
		type Maybe = LuaTuple<[] | Row>;
		function read(): Maybe {
			return pair();
		}
		function count<T extends unknown[], C extends { extra: number }>(
			this: { base: number },
			fn: () => LuaTuple<T>,
			options: C,
		) {
			const values: T = fn();
			return this.base + options.extra + values.size();
		}

		const counter = { base: 3, count };
		expect(counter.count(read, { extra: 1 })).to.equal(6);
	});

	it("should honor concrete return types in inherited, indexed and conditional signatures", () => {
		interface Box<T> {
			read?: () => T;
		}
		interface Api<T> extends Box<T> {}
		const api: Api<Pair> = { read: pair };
		const { read = pair } = api;
		expect(read()[1]).to.equal(8);
		expect(api.read?.()[1]).to.equal(8);

		interface Readers<T> {
			[key: string]: () => T;
		}
		const readers: Readers<Pair> = { first: pair };
		function invoke(key: string) {
			return readers[key]()[1];
		}
		expect(invoke("first")).to.equal(8);

		type Read<T> = () => T extends true ? Pair : Row;
		const fn: Read<true> = pair;
		expect(fn()[1]).to.equal(8);
	});

	it("should preserve a union of zero or two returns", () => {
		function maybe(ok: boolean): LuaTuple<[] | Row> {
			if (ok) {
				return pair();
			}
			return $tuple();
		}
		expect(select("#", ...maybe(false))).to.equal(0);
		expect(select("#", ...maybe(true))).to.equal(2);
		expect(maybe(true)[1]).to.equal(8);
	});

	it("should iterate named and bounded multiple-return types", () => {
		function first<T extends LuaTuple<unknown[]>>(iterator: IterableFunction<T>) {
			for (const item of iterator) {
				return item[1];
			}
		}
		expect(first(string.gmatch("ab", "(.)(.)"))).to.equal("b");

		const iterator = pair as IterableFunction<Pair>;
		for (const item of iterator) {
			expect(item[1]).to.equal(8);
			break;
		}
	});

	it("should match callback types by property across different aliases", () => {
		type Api<T, K> = { read: () => T; key: K };
		type Reverse<K, T> = { read: () => T; key: K };
		function make<K>(key: K): Api<Pair, K> {
			return { read: pair, key };
		}
		const fn: (key: number) => Reverse<number, Pair> = make;
		expect(fn(1).read()[1]).to.equal(8);
	});

	it("should respect the return convention through super and template tags", () => {
		class Base {
			read() {
				return pair();
			}
		}
		class Derived extends Base {
			first() {
				return super.read()[0];
			}
			second() {
				return super["read"]()[1];
			}
		}
		function tag(_parts: TemplateStringsArray, value = 7): Pair {
			return $tuple(value, value + 1);
		}
		const instance = new Derived();
		expect(instance.first()).to.equal(7);
		expect(instance.second()).to.equal(8);
		expect(tag`hello`[1]).to.equal(8);
		const [a, b] = tag`value ${9}`;
		expect(a).to.equal(9);
		expect(b).to.equal(10);
	});

	it("should keep the index inside an optional call's guard", () => {
		let index = 1;
		function read(fn?: () => Pair) {
			return fn?.()![index++];
		}
		expect(read()).to.equal(undefined);
		expect(index).to.equal(1);
		expect(read(pair)).to.equal(8);
		expect(index).to.equal(2);
	});

	it("should use table semantics for computed indices and evaluate deleted calls", () => {
		function read(index: number) {
			return pair()[index];
		}
		expect(read([1].indexOf(2))).to.equal(undefined);
		expect(read(-2)).to.equal(undefined);
		expect(read(0.5)).to.equal(undefined);
		expect(read(0 / 0)).to.equal(undefined);
		expect(read(1)).to.equal(8);

		let calls = 0;
		function values(): LuaTuple<[number?, number?]> {
			calls++;
			return $tuple(7, 8);
		}
		delete values()[1];
		expect(calls).to.equal(1);
	});

	it("should return the original right hand side from a destructuring assignment", () => {
		let a: number;
		let b: number;
		const row = ([a, b] = pair());
		expect(row[0]).to.equal(7);
		expect(a).to.equal(7);
		expect(b).to.equal(8);

		let success: boolean;
		let reason: unknown;
		const result = ([success, reason] = pcall(() => {}));
		expect(result[0]).to.equal(true);
		expect(success).to.equal(true);
		expect(reason).to.equal(undefined);
	});

	it("should preserve return counts, including through try and finally", () => {
		function none(): undefined {}
		function values() {
			return $tuple(7, none());
		}
		function relay(): LuaTuple<[number, undefined]> {
			try {
				return values();
			} finally {
				expect(true).to.equal(true);
			}
		}
		expect(select("#", ...values())).to.equal(2);
		expect(select("#", ...relay())).to.equal(2);
		function stop() {
			try {
				return;
			} finally {
				expect(true).to.equal(true);
			}
		}
		expect(select("#", ...pcall(stop))).to.equal(2);
		const count = utf8.len("abc");
		expect(select("#", ...count)).to.equal(1);
		if (count[0] !== false) {
			expect(select("#", ...count)).to.equal(1);
		}
	});

	it("should supply one nil when removing a missing pair", () => {
		const rows = new Array<Pair>();
		function show(fn: (value: unknown) => string) {
			return fn(rows.shift());
		}
		expect(show(tostring)).to.equal("nil");
	});
};

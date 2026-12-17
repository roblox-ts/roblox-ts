import { read as lookup } from "../helpers/util/tupleCallbacks";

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

	it("should select unpacked returns from imported and typed functions", () => {
		type Pair = LuaTuple<[number, number]>;
		const pair = [7, 8] as Pair;
		const read: () => Pair = () => identity(pair);

		// prettier-ignore
		const [first, second] = (lookup());
		expect(first).to.equal(7);
		expect(second).to.equal(8);
		let assigned = 0;
		// prettier-ignore
		[, assigned] = (read());
		expect(assigned).to.equal(8);

		const alias: () => Pair = lookup;
		// prettier-ignore
		expect((alias())[1]).to.equal(8);
		expect(lookup()[1]).to.equal(8);
		// prettier-ignore
		expect(((lookup()))[1]).to.equal(8);
		// prettier-ignore
		expect((read())[1]).to.equal(8);
		expect(read?.()![1]).to.equal(8);
		// prettier-ignore
		expect((lookup?.()!)[1]).to.equal(8);

		function combine(...args: number[]) {
			return args[0] * 10 + args[1];
		}
		expect(combine(...read())).to.equal(78);
	});

	it("should keep a table element and nil slots in unpacked returns", () => {
		const item = [7];
		const one = [item] as LuaTuple<[number[]]>;
		const values = [undefined, item, undefined] as LuaTuple<[undefined, number[], undefined]>;
		function single() {
			return one;
		}
		function read() {
			return values;
		}

		// prettier-ignore
		expect((single())[0]).to.equal(item);
		// prettier-ignore
		expect((read())[0]).to.equal(undefined);
		expect(read?.()![1]).to.equal(item);
		// prettier-ignore
		expect((read())[2]).to.equal(undefined);
	});

	it("should index a stored generic result once even when the index needs a capture", () => {
		type Pair = LuaTuple<[number, number]>;
		const pair = [7, 8] as Pair;
		let index = 0;
		function keep<T>(value: T) {
			index = 1;
			return value;
		}
		function capture<T>(value: T) {
			return () => value;
		}
		const read = capture(pair);

		// prettier-ignore
		expect((keep(pair))[index++]).to.equal(8);
		expect(index).to.equal(2);
		expect(keep(pair)[1]).to.equal(8);
		expect(capture(pair)()[1]).to.equal(8);
		expect(read()[1]).to.equal(8);
		const [a, b] = keep(pair);
		expect(a).to.equal(7);
		expect(b).to.equal(8);
		let assigned = 0;
		[, assigned] = read();
		expect(assigned).to.equal(8);
		expect(read?.()![1]).to.equal(8);
		// prettier-ignore
		expect((read?.()!)[1]).to.equal(8);
	});

	it("should keep side effects in an asserted optional chain", () => {
		let trace = "";
		const lookupPair = new Map([[1, [7, 8] as LuaTuple<[number, number]>]]);
		function read() {
			trace += "r";
			return lookupPair.get(1)!;
		}
		function key() {
			trace += "k";
			return 1;
		}

		const box = { get: () => lookupPair.get(1)! };
		expect(box.get?.()![0]).to.equal(7);
		expect(box.get?.()![1]).to.equal(8);
		expect(read?.()![key()]).to.equal(8);
		expect(trace).to.equal("rk");
		function absent(callback?: typeof read) {
			return callback?.()![key()];
		}
		expect(absent()).to.equal(undefined);
		expect(trace).to.equal("rk");
	});

	it("should preserve stored results when an optional callback can change", () => {
		type Pair = LuaTuple<[number, number]>;
		function capture<T>(value: T) {
			return () => value;
		}
		const stored = capture([7, 8] as Pair);
		function choose(raw: boolean) {
			const read: () => Pair = raw ? lookup : () => stored();
			let index = 1;
			return read?.()![index++];
		}

		expect(choose(false)).to.equal(8);

		function invoke(fn: typeof lookup) {
			// prettier-ignore
			return (fn())[1];
		}
		expect(invoke(() => stored())).to.equal(8);
		const box = { read: () => $tuple(7, 8) as Pair, other: lookup };
		function call(key: "read" | "other") {
			return box[key]()[1];
		}
		expect(call("read")).to.equal(8);
		box.read = () => stored();
		expect(box.read?.()![1]).to.equal(8);

		let mutable = { read: () => $tuple(7, 8) as Pair };
		mutable = { read: () => stored() };
		expect(mutable.read?.()![1]).to.equal(8);

		let read: () => Pair = lookup;
		read = () => stored();
		expect(read?.()![1]).to.equal(8);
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

		trace = "";
		expect(pair()[key()]).to.equal(8);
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

	it("should select explicit tuple returns through different branches and arrow functions", () => {
		const pair = () => $tuple(7, 8);
		function choose(first: boolean) {
			if (first) {
				return $tuple(3, 4);
			}
			return $tuple(7, 8);
		}

		// prettier-ignore
		expect((pair())[1]).to.equal(8);
		// prettier-ignore
		expect((choose(true))[1]).to.equal(4);
	});

	it("should preserve a stored table behind a concrete tuple signature", () => {
		type Pair = LuaTuple<[number, number]>;
		function pair(): Pair {
			return $tuple(7, 8);
		}
		function keep<T>(value: T): T {
			return value;
		}
		function read(raw: boolean): Pair {
			if (raw) {
				return $tuple(1, 2);
			}
			return keep(pair());
		}
		function capture<T>(value: T) {
			return () => value;
		}

		const stored = capture(pair());
		// prettier-ignore
		expect((read(false))[1]).to.equal(8);
		// prettier-ignore
		expect((stored())[1]).to.equal(8);
		// prettier-ignore
		expect((capture(pair())())[1]).to.equal(8);
	});

	it("should select forwarded returns through an indexed access type", () => {
		type Pair = LuaTuple<[number, number]>;
		function pair(): Pair {
			return $tuple(7, 8);
		}
		function invoke<T, K extends keyof T>(fn: () => T[K]): T[K] {
			return fn();
		}

		expect(invoke<{ pair: Pair }, "pair">(() => pair())[1]).to.equal(8);
	});

	it("should preserve a table first element when unpack drops a trailing nil", () => {
		type Values = LuaTuple<[number[], number | undefined]>;
		function invoke<T>(fn: () => T): T {
			return fn();
		}
		function pair(): Values {
			return $tuple([7], undefined);
		}
		function read(): Values {
			const values = pair();
			return values;
		}

		expect(invoke(() => read())[0][0]).to.equal(7);
	});
};

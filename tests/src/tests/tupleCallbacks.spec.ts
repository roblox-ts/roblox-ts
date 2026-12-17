import { read as imported, stored } from "../helpers/util/tupleCallbacks";
import * as callbacks from "../helpers/util/tupleCallbacks";

type Pair = LuaTuple<[number, number]>;

function keep<T>(value: T): T {
	return value;
}

export = () => {
	const pair = [7, 8] as Pair;
	const values = new Map([[1, pair]]);

	it("should collect the same values from inline, named and forwarded lookups", () => {
		function read(key: number): Pair {
			return values.get(key)!;
		}

		function maybe(key: number): Pair | undefined {
			return values.get(key);
		}

		const alias: (key: number) => Pair = read;
		const rows = [1].map(key => values.get(key)!);
		expect(rows[0][0]).to.equal(7);
		expect(rows[0][1]).to.equal(8);
		expect([1].map(read)[0][1]).to.equal(8);
		expect([1].map(key => maybe(key)!)[0][1]).to.equal(8);
		expect([1].map(alias)[0][1]).to.equal(8);
		expect([1].map(key => alias(key))[0][1]).to.equal(8);
		expect([1].map(imported)[0][1]).to.equal(8);
		expect([1].map(key => callbacks.read(key))[0][1]).to.equal(8);
		expect([1].map(stored)[0][1]).to.equal(8);
	});

	it("should preserve stored tables until a multiple-return boundary", () => {
		const alias: (value: Pair) => Pair = value => keep(value);
		const [firstValue, secondValue] = alias(pair);
		expect(firstValue).to.equal(7);
		expect(secondValue).to.equal(8);
		expect([pair].map(alias)[0][1]).to.equal(8);

		expect([pair].map(keep)[0]).to.equal(pair);
		expect([1].map(() => keep(pair))[0]).to.equal(pair);

		function fromLocal(): Pair {
			const box = keep(pair);
			expect(box).to.equal(pair);
			return box;
		}
		const [first, second] = fromLocal();
		expect(first).to.equal(7);
		expect(second).to.equal(8);
		expect([1].map(() => fromLocal())[0][1]).to.equal(8);
		expect([1].map(() => identity(keep(pair)))[0][1]).to.equal(8);
		expect([1].mapFiltered(() => identity<Pair | undefined>(pair))[0]).to.equal(pair);

		function map(source: typeof callbacks) {
			return [1].map(source.read);
		}
		expect(map({ read: () => keep(pair), stored })[0][1]).to.equal(8);
	});

	it("should filter missing lookups but retain tuples with nil slots", () => {
		type Row = LuaTuple<[number | undefined, number]>;
		const row = [undefined, 8] as Row;
		const entries = new Map([[1, row]]);
		const filtered = [2, 1].mapFiltered(key => entries.get(key));
		expect(filtered.size()).to.equal(1);
		expect(filtered[0]).to.equal(row);

		let calls = 0;
		const present = [1, 1].mapFiltered(key => {
			calls++;
			return entries.get(key)!;
		});
		expect(calls).to.equal(2);
		expect(present.size()).to.equal(2);
		expect(present[0][0]).to.equal(undefined);
		expect(present[1][1]).to.equal(8);
	});

	it("should distinguish a single table element from a stored tuple", () => {
		type One = LuaTuple<[Pair]>;
		const one = [pair] as One;
		const rows = new Map([[1, one]]);
		expect([1].map(() => rows.get(1)!)[0][0]).to.equal(pair);
		expect([1].map(() => keep(one))[0]).to.equal(one);
		expect([1].mapFiltered(() => $tuple(pair))[0][0]).to.equal(pair);
	});

	it("should pass a stored table through a collection without adding another layer", () => {
		type One = LuaTuple<[unknown]>;
		const shared = [7] as One;
		function raw(): One {
			return $tuple(shared);
		}
		function check(input: One) {
			const entries = new Map([[1, input]]);
			return [1].map(k => entries.get(k)!)[0][0];
		}

		expect(check(raw())).to.equal(shared);
		expect(check(keep(shared))).to.equal(7);
	});

	it("should retain all accumulator values between calls and after the loop", () => {
		let total = 0;
		const result = [1, 1].reduce((previous, key) => {
			total += previous[1];
			return values.get(key)!;
		}, pair);
		expect(total).to.equal(16);
		expect(result[1]).to.equal(8);

		const sum = [1, 2].reduce((previous, n) => $tuple(previous[0] + n, previous[1]), pair);
		expect(sum[0]).to.equal(10);
		expect(sum[1]).to.equal(8);
		expect([pair, pair].reduce(previous => keep(previous))).to.equal(pair);
		expect([1, 2].reduce(keep<Pair>, pair)).to.equal(pair);
		expect(new Array<number>().reduce(() => pair, pair)).to.equal(pair);
	});

	it("should return both values through branches and recursive calls", () => {
		function choose(key: number): Pair {
			if (key === 1) {
				return keep(pair);
			}
			return imported(1);
		}

		function recursive(key: number): Pair {
			if (key === 1) {
				return keep(pair);
			}
			return recursive(1);
		}

		function capture<T>(value: T) {
			return () => value;
		}

		const rows = [1, 2].map(choose);
		expect(rows[0][0]).to.equal(7);
		expect(rows[0][1]).to.equal(8);
		expect(rows[1][1]).to.equal(8);
		expect([2].map(recursive)[0][1]).to.equal(8);
		expect([1].map(capture(pair))[0]).to.equal(pair);
		expect([1].map({ read: () => keep(pair) }.read)[0][1]).to.equal(8);
	});

	it("should preserve filtering across nullable callbacks and fallthrough", () => {
		function sometimes(key: number): Pair | undefined {
			if (key === 1) {
				return values.get(key);
			}
		}

		function filtered(read: typeof sometimes) {
			return [1, 2].mapFiltered(read);
		}
		expect(filtered(sometimes)[0]).to.equal(pair);
		expect([1, 2].mapFiltered(sometimes).size()).to.equal(1);

		const forwarded = [2, 1].mapFiltered(key => {
			return sometimes(key);
		});
		expect(forwarded.size()).to.equal(1);
		expect(forwarded[0]).to.equal(pair);
	});

	it("should keep a nullable reducer result as one table", () => {
		type One = LuaTuple<[number]>;
		function step(previous: One | undefined, n: number): One | undefined {
			if (n === 1) {
				return $tuple(50);
			}
			return previous;
		}
		expect([1].reduce(step, undefined)?.[0]).to.equal(50);
	});
};

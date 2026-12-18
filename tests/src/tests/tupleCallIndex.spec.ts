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

	it("should return one table for a nullable tuple", () => {
		type Pair = LuaTuple<[number, number]>;
		function pair(): [number, number] | undefined {
			return $tuple(7, 8);
		}
		function stored(value: Pair, enabled: boolean): [number, number] | undefined {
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

	it("should keep a stored pair distinct from multiple returns", () => {
		type Pair = LuaTuple<[number, number]>;
		function pair(): Pair {
			return $tuple(7, 8);
		}
		function keep<T extends Pair>(value: T): T {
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

		type Row = [number, number];
		const stored = capture<Row>(pair());
		// prettier-ignore
		expect((read(false))[1]).to.equal(8);
		// prettier-ignore
		expect((stored())[1]).to.equal(8);
		// prettier-ignore
		expect((capture<Row>(pair())())[1]).to.equal(8);
	});

	it("should select forwarded returns through an indexed access type", () => {
		type Pair = LuaTuple<[number, number]>;
		function pair(): Pair {
			return $tuple(7, 8);
		}
		function invoke<T extends Record<K, unknown[]>, K extends keyof T>(fn: () => LuaTuple<T[K]>): LuaTuple<T[K]> {
			return fn();
		}

		expect(invoke<{ pair: [number, number] }, "pair">(pair)[1]).to.equal(8);
	});

	it("should preserve a table first element when unpack drops a trailing nil", () => {
		type Values = LuaTuple<[number[], number | undefined]>;
		function invoke<T extends Values>(fn: () => T): T {
			return fn();
		}
		function pair(): Values {
			return $tuple([7], undefined);
		}
		function read(): Values {
			const values = pair();
			return values;
		}

		expect(invoke(read)[0][0]).to.equal(7);
	});
};

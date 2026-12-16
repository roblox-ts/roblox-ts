export = () => {
	it("should retain tuple accumulators between reducer callbacks", () => {
		const singleton = [7] as LuaTuple<[number]>;
		const singletonResult = [0].reduce(() => singleton, singleton);
		expect(singletonResult[0]).to.equal(7);

		const initial = [0, "initial"] as LuaTuple<[number, string]>;
		const result = [1, 2].reduce((previous, value) => {
			return $tuple(previous[0] + value, `${previous[1]}:${value}`);
		}, initial);
		expect(result[0]).to.equal(3);
		expect(result[1]).to.equal("initial:1:2");

		const withoutInitial = [initial, initial].reduce(previous => {
			return $tuple(previous[0] + 1, "reduced");
		});
		expect(withoutInitial[0]).to.equal(1);
		expect(withoutInitial[1]).to.equal("reduced");

		const args = [(previous: typeof initial) => previous, initial] as const;
		const spread = [1, 2].reduce(...args);
		expect(spread[1]).to.equal("initial");
	});

	it("should preserve the final capture for a nullable tuple callback", () => {
		type One = LuaTuple<[number]>;
		function step(previous: One | undefined, n: number): One | undefined {
			if (n === 1) {
				return $tuple(50);
			}
			return previous;
		}

		const value = [1].reduce(step, undefined);
		expect(value?.[0]).to.equal(50);
	});

	it("should capture a tuple-producing callback when the accumulator allows undefined", () => {
		const result = [1].reduce<LuaTuple<[number, number]> | undefined>(() => $tuple(3, 4), undefined);
		expect(result?.[1]).to.equal(4);
	});

	it("should leave overloaded scalar reducers unchanged", () => {
		type Pair = LuaTuple<[number, number]>;
		function step(value: Pair): Pair;
		function step(value: number): number;
		function step(value: number | Pair) {
			if (typeIs(value, "number")) {
				return value + 1;
			}
			return $tuple(value[0] + 1, value[1]);
		}

		expect([1, 2].reduce(step, 0)).to.equal(2);
	});

	it("should only capture forwarded calls known to return multiple values", () => {
		type Pair = LuaTuple<[number, number]>;
		function pair(): Pair {
			return $tuple(50, 60);
		}
		function keep<T>(value: T) {
			return value;
		}

		const value = [1, 2].reduce(() => pair(), pair());
		expect(value[1]).to.equal(60);

		let total = 0;
		[pair(), pair(), pair()].reduce(previous => {
			total += previous[0];
			return keep(previous);
		});
		expect(total).to.equal(100);
	});

	it("should keep the existing capture for opaque reducer declarations", () => {
		type One = LuaTuple<[number]>;
		function apply(step: (previous: One) => One) {
			const initial = [1] as One;
			const result = [0].reduce(step, initial);
			expect(result[0]).to.equal(2);
		}

		apply(() => $tuple(2));
	});

	it("should preserve untouched tuple accumulators and forward reduced tuples", () => {
		const tuple = [5, "five"] as LuaTuple<[number, string]>;
		expect(new Array<number>().reduce(() => tuple, tuple)).to.equal(tuple);
		expect([tuple].reduce(() => tuple)).to.equal(tuple);

		function reduce() {
			return [0].reduce(() => tuple, tuple);
		}
		const [first, second] = reduce();
		expect(first).to.equal(5);
		expect(second).to.equal("five");
	});
};

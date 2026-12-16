export = () => {
	it("should evaluate a computed key once before an inline read", () => {
		const values = [10, 20];
		let calls = 0;
		function key() {
			return calls++;
		}

		values[key()] += values[1];

		expect(calls).to.equal(1);
		expect(values[0]).to.equal(30);
		expect(values[1]).to.equal(20);
	});

	it("should read the original receiver once before a mutating call", () => {
		const first = { n: 2 };
		const second = { n: 3 };
		let calls = 0;
		function target() {
			return ++calls === 1 ? first : second;
		}
		function change() {
			first.n = 100;
			return 5;
		}

		target().n *= change();

		expect(calls).to.equal(1);
		expect(first.n).to.equal(10);
		expect(second.n).to.equal(3);
	});

	it("should preserve the receiver, key and old value across assignment prerequisites", () => {
		const values = [10, 20];
		let trace = "";
		function target() {
			trace += "t";
			return values;
		}
		function key() {
			trace += "k";
			return 0;
		}

		target()[key()] += values[0] = 5;

		expect(trace).to.equal("tk");
		expect(values[0]).to.equal(15);
	});

	it("should store through the original local even when the right side rebinds it", () => {
		const original = { n: 2 };
		let current = original;
		function change() {
			current = { n: 100 };
			return 3;
		}

		current.n += change();

		expect(original.n).to.equal(5);
		expect(current.n).to.equal(100);
	});

	it("should return the sum using the original entry when the right side replaces the array", () => {
		const original = [10, 20];
		let current = original;
		let trace = "";
		function key() {
			trace += "k";
			return 0;
		}
		function change() {
			trace += "r";
			current[0] = 100;
			current = [50];
			return 3;
		}

		const result = (current[key()] += change());

		expect(trace).to.equal("kr");
		expect(result).to.equal(13);
		expect(original[0]).to.equal(13);
		expect(current[0]).to.equal(50);
	});

	it("should preserve the original key when the member read rebinds it", () => {
		let key = "a";
		const target: Record<string, number> = {};
		setmetatable(target, {
			__index: () => {
				key = "b";
				return 2;
			},
		});

		target[key] += 3;

		expect(key).to.equal("b");
		expect(target.a).to.equal(5);
	});

	it("should return the computed value without reading the property again", () => {
		let reads = 0;
		let written: unknown;
		const target = new Array<number>();
		setmetatable(target, {
			__index: () => {
				reads++;
				return 10;
			},
			__newindex: (_, index, value) => {
				written = value;
			},
		});

		const result = (target[0] += 5);

		expect(reads).to.equal(1);
		expect(written).to.equal(15);
		expect(result).to.equal(15);

		const masked = (target[0] &= 3);

		expect(reads).to.equal(2);
		expect(written).to.equal(2);
		expect(masked).to.equal(2);
	});
};

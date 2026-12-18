export = () => {
	it("should preserve stored tuples and missing map entries", () => {
		const tuple = [1, "one"] as LuaTuple<[number, string]>;
		const values = new Map<string, LuaTuple<[number, string]>>([["present", tuple]]);
		const present = values.get("present");
		const missing = values.get("missing");
		expect(present).to.equal(tuple);
		expect(missing).to.equal(undefined);
		expect(values.get("present")?.[1]).to.equal("one");
		expect(values.get("missing")?.[1]).to.equal(undefined);

		const readonlyValues: ReadonlyMap<string, LuaTuple<[number, string]>> = values;
		expect(readonlyValues.get("present")).to.equal(tuple);
		expect(readonlyValues.get("missing")).to.equal(undefined);
		function checkOptional(map: typeof values | undefined, expected: typeof tuple | undefined) {
			const result = map?.get("present");
			expect(result).to.equal(expected);
		}
		checkOptional(values, tuple);
		checkOptional(undefined, undefined);
	});

	it("should preserve stored tuples through pop and find", () => {
		const tuple = [2, "two"] as LuaTuple<[number, string]>;
		const values = [tuple];
		expect(values.find(() => true)).to.equal(tuple);
		expect(values.find(() => false)).to.equal(undefined);
		expect(values.pop()).to.equal(tuple);
		expect(values.pop()).to.equal(undefined);
		expect(values.find(() => true)).to.equal(undefined);
		values.push(tuple);
		expect(values.unorderedRemove(0)).to.equal(tuple);
		expect(values.unorderedRemove(0)).to.equal(undefined);
		expect(identity(tuple) === tuple).to.equal(true);
	});

	it("should preserve stored tuples returned by table removal calls", () => {
		const tuple = [3, "three"] as LuaTuple<[number, string]>;
		const values = [tuple, tuple, tuple, tuple];
		expect(values.shift()).to.equal(tuple);
		expect(values.remove(0)).to.equal(tuple);
		expect(values.shift()![1]).to.equal("three");
		const [first, second] = values.remove(0)!;
		expect(first).to.equal(3);
		expect(second).to.equal("three");
		expect(values.shift()).to.equal(undefined);
		expect(values.remove(0)).to.equal(undefined);

		values.push(tuple, tuple);
		let assignedFirst = 0;
		let assignedSecond = "";
		[assignedFirst, assignedSecond] = values.shift()!;
		expect(assignedFirst).to.equal(3);
		expect(assignedSecond).to.equal("three");
		function take(): LuaTuple<[number, string]> {
			return values.remove(0)!;
		}
		const [returnedFirst, returnedSecond] = take();
		expect(returnedFirst).to.equal(3);
		expect(returnedSecond).to.equal("three");
	});

	it("should capture stored tuples before effectful indices without boxing again", () => {
		const tuple = [4, "four"] as LuaTuple<[number, string]>;
		const values = new Map<string, LuaTuple<[number, string]>>([["present", tuple]]);
		let calls = 0;
		function index() {
			calls++;
			values.delete("present");
			return 1 as const;
		}
		expect(values.get("present")![index()]).to.equal("four");
		expect(calls).to.equal(1);

		const array = [tuple, tuple];
		let i = 0;
		expect(array.shift()![i++]).to.equal(4);
		expect(array.remove(0)![i++]).to.equal("four");
		expect(array.size()).to.equal(0);
		expect(i).to.equal(2);
	});

	it("should run discarded optional tuple shifts", () => {
		const tuple = [1, "one"] as LuaTuple<[number, string]>;
		const values = [tuple];
		function shift(array: typeof values | undefined) {
			array?.shift();
		}

		shift(undefined);
		shift(values);
		expect(values.size()).to.equal(0);
	});

	it("should run discarded optional tuple removals and guard their arguments", () => {
		const tuple = [1, "one"] as LuaTuple<[number, string]>;
		const values = [tuple];
		let calls = 0;
		function index() {
			calls++;
			return 0;
		}
		function remove(array: typeof values | undefined) {
			array?.remove(index());
		}

		remove(undefined);
		expect(calls).to.equal(0);
		remove(values);
		expect(values.size()).to.equal(0);
		expect(calls).to.equal(1);
	});

	it("should preserve used optional tuple removal results", () => {
		const tuple = [1, "one"] as LuaTuple<[number, string]>;
		function check(array: Array<typeof tuple> | undefined, expected: typeof tuple | undefined) {
			expect(array?.shift()).to.equal(expected);
			expect(array?.remove(0)).to.equal(expected);
			expect(array?.shift()?.[1]).to.equal(expected?.[1]);
			expect(array?.remove(0)?.[0]).to.equal(expected?.[0]);
		}

		check([tuple, tuple, tuple, tuple], tuple);
		check([], undefined);
		check(undefined, undefined);
	});

	it("should retain multiple return values from string macros", () => {
		const result = "abc".find("b");
		expect(result[0]).to.equal(2);
		expect(result[1]).to.equal(2);
		const [first, last] = "abc".find("b");
		expect(first).to.equal(2);
		expect(last).to.equal(2);
		expect("abc".find("b")[1]).to.equal(2);

		let i = 0;
		// prettier-ignore
		expect(("abc".find("b"))[i++]).to.equal(2);
		expect(i).to.equal(1);

		function find() {
			return "abc".find("b");
		}
		const [returnedFirst, returnedLast] = find();
		expect(returnedFirst).to.equal(2);
		expect(returnedLast).to.equal(2);
	});
};

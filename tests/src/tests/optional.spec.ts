export = () => {
	it("should evaluate the key and arguments only after their respective optional checks", () => {
		let index = 0;
		let args = 0;

		function call(callbacks: Array<(value: number) => number> | undefined) {
			return callbacks?.[index++]?.(++args);
		}

		expect(call(undefined)).to.equal(undefined);
		expect(index).to.equal(0);
		expect(args).to.equal(0);

		expect(call([])).to.equal(undefined);
		expect(index).to.equal(1);
		expect(args).to.equal(0);

		expect(call([() => 0, value => value + 10])).to.equal(11);
		expect(index).to.equal(2);
		expect(args).to.equal(1);
	});

	it("should guard an asserted chain until explicit parentheses end it", () => {
		let i = 0;
		function read(callback?: () => number[]) {
			return callback?.()![i++];
		}

		expect(read()).to.equal(undefined);
		expect(i).to.equal(0);
		expect(read(() => [7])).to.equal(7);
		expect(i).to.equal(1);

		function outside(callback?: () => number[]) {
			return (callback?.())![i++];
		}
		expect(() => outside()).to.throw();
		expect(i).to.equal(2);
	});

	describe("should support optional function calls", () => {
		const foo = (() => "bar") as (() => void) | undefined;
		expect(foo?.()).to.equal("bar");
	});
};

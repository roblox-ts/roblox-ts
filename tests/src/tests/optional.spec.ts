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

	describe("should support optional function calls", () => {
		const foo = (() => "bar") as (() => void) | undefined;
		expect(foo?.()).to.equal("bar");
	});
};

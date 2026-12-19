export = () => {
	it("should select the constructor before updating the index in an argument", () => {
		class A {
			constructor(readonly value: number) {}
		}
		class B extends A {}
		const choices = [A, B];
		let index = 0;

		const instance = new choices[index](index++);
		expect(instance instanceof B).to.equal(false);
		expect(instance.value).to.equal(0);
		expect(index).to.equal(1);
	});

	it("should select the tag before updating the index in an interpolation", () => {
		function first(_strings: TemplateStringsArray, value: number) {
			return $tuple("first", value);
		}
		function second(_strings: TemplateStringsArray, value: number) {
			return $tuple("second", value);
		}
		const tags = [first, second];
		let index = 0;

		const [name, value] = tags[index]`${index++}`;
		expect(name).to.equal("first");
		expect(value).to.equal(0);
		expect(index).to.equal(1);
	});

	it("should evaluate each lookup once before reading its argument", () => {
		class Box {
			constructor(readonly value: number) {}
		}
		function tag(_strings: TemplateStringsArray, value: number) {
			return value;
		}
		let n = 0;
		function choose() {
			n++;
			return 0;
		}

		const boxes = [Box];
		const tags = [tag];
		expect(new boxes[choose()](n++).value).to.equal(1);
		expect(tags[choose()]`${n++}`).to.equal(3);
		expect(n).to.equal(4);
	});
};

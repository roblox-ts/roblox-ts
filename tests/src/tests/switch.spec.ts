export = () => {
	it("should compare allocated case values by identity and preserve operand order", () => {
		const events = new Array<string>();
		function value() {
			events.push("value");
			return 1;
		}
		function key() {
			events.push("key");
			return "key";
		}
		function classify(input: unknown) {
			switch (input) {
				case () => 1:
				case [1]:
				case [value()]:
				case new Set([1]):
				case new Set([value()]):
				case { key: 1 }:
				case { [key()]: 1 }:
				case { key: value() }:
				case -1:
				case -value():
					return "matched";
				default:
					return "different";
			}
		}

		expect(classify({ key: 1 })).to.equal("different");
		expect(events.join(",")).to.equal("value,value,key,value,value");
	});

	it("should evaluate conditional case values against the original discriminant", () => {
		let mutable = 1;
		function classify(input: number) {
			switch (input) {
				case true ? 0 : 1:
					return "zero";
				case true ? mutable : 0:
					return "first";
				case false ? 0 : mutable + 1:
					return "second";
				// prettier-ignore
				case (mutable + 2):
					mutable = 10;
					return "third";
				default:
					return "missing";
			}
		}

		expect(classify(0)).to.equal("zero");
		expect(classify(1)).to.equal("first");
		expect(classify(2)).to.equal("second");
		expect(classify(3)).to.equal("third");
		expect(mutable).to.equal(10);
	});

	it("should support switch statements with fall through", () => {
		function foo(s: string) {
			switch (s) {
				case "a":
				case "b":
					return 1;
				case "c":
					return 2;
				case "d":
					if (true) {
						break;
					}
				case "e": {
					return 4;
				}
				default:
					return -1;
			}
			return 3;
		}

		expect(foo("a")).to.equal(1);
		expect(foo("b")).to.equal(1);
		expect(foo("c")).to.equal(2);
		expect(foo("d")).to.equal(3);
		expect(foo("e")).to.equal(4);
		expect(foo("f")).to.equal(-1);
	});

	it("should support switch statements without fall through", () => {
		function bar(s: string) {
			switch (s) {
				case "a":
					return 1;
				case "b":
					return 2;
				case "c":
					return 3;
			}
			return 4;
		}

		expect(bar("a")).to.equal(1);
		expect(bar("b")).to.equal(2);
		expect(bar("c")).to.equal(3);
		expect(bar("d")).to.equal(4);
	});

	it("should evaluate each case expression once", () => {
		let evaluations = 0;
		function getCase(value: number) {
			evaluations++;
			return value;
		}

		switch (3) {
			case getCase(1):
			case getCase(2):
			case getCase(3):
				break;
			case getCase(4):
				break;
		}

		expect(evaluations).to.equal(3);
	});

	it("should evaluate the switch expression only once", () => {
		let a = 1;
		let matchedAfterMutation = false;

		function increaseA() {
			a++;
			return 0;
		}

		switch (a) {
			case increaseA():
				break;
			case 2:
				matchedAfterMutation = true;
				break;
		}

		expect(matchedAfterMutation).to.equal(false);
	});

	it("should retain the original parameter when case expressions assign to it", () => {
		function assign(value: number) {
			switch (value) {
				case (value = 2):
					return "two";
				default:
					return "original";
			}
		}

		function call(value: number) {
			function change() {
				value = 2;
				return 0;
			}

			switch (value) {
				case change():
					return "zero";
				case 2:
					return "two";
				default:
					return "original";
			}
		}

		expect(assign(1)).to.equal("original");
		expect(assign(2)).to.equal("two");
		expect(call(1)).to.equal("original");
		expect(call(2)).to.equal("two");
	});

	it("should preserve fallthrough after reassigning a literal switch operand", () => {
		function classify(value: string) {
			const events = new Array<string>();
			switch (value) {
				case "a":
					events.push("a");
					value = "changed";
				case "b":
					events.push("b");
				case "c":
					events.push("c");
					break;
				default:
					events.push("default");
			}

			return `${events.join(",")}:${value}`;
		}

		expect(classify("a")).to.equal("a,b,c:changed");
		expect(classify("b")).to.equal("b,c:b");
		expect(classify("c")).to.equal("c:c");
		expect(classify("missing")).to.equal("default:missing");
	});

	it("should fall through from the last case into default", () => {
		function classify(value: number) {
			const events = new Array<string>();
			switch (value) {
				case 1:
					events.push("one");
					break;
				case 2:
					events.push("two");
				default:
					events.push("default");
			}

			return events.join(",");
		}

		expect(classify(1)).to.equal("one");
		expect(classify(2)).to.equal("two,default");
		expect(classify(3)).to.equal("default");
	});

	it("should test cases after default before selecting default", () => {
		let labelCalls = 0;
		function label() {
			labelCalls++;
			return "c";
		}
		function middle(value: string) {
			switch (value) {
				case "a":
					return 10;
				default:
					return 30;
				case label():
					return 20;
			}
		}

		expect(middle("a")).to.equal(10);
		expect(labelCalls).to.equal(0);
		expect(middle("c")).to.equal(20);
		expect(labelCalls).to.equal(1);
		expect(middle("z")).to.equal(30);
		expect(labelCalls).to.equal(2);
	});

	it("should fall through from default into the cases after it", () => {
		function classify(value: string) {
			const events = new Array<string>();
			function label(name: string) {
				events.push(`test ${name}`);
				return name;
			}
			switch (value) {
				case "a":
					events.push("a");
				default:
					events.push("default");
				case label("b"):
					events.push("b");
				case "c":
					events.push("c");
					break;
				case "d":
					events.push("d");
			}

			return events.join(",");
		}

		expect(classify("a")).to.equal("a,default,b,c");
		expect(classify("b")).to.equal("test b,b,c");
		expect(classify("c")).to.equal("test b,c");
		expect(classify("d")).to.equal("test b,d");
		expect(classify("missing")).to.equal("test b,default,b,c");
	});

	it("should test consecutive case expressions after default in order", () => {
		const events = new Array<string>();
		function label(name: string) {
			events.push(name);
			return name;
		}
		function classify(value: string) {
			switch (value) {
				default:
					return "default";
				case label("a"):
				case label("b"):
					return "ab";
				case label("c"):
					return "c";
			}
		}

		expect(classify("a")).to.equal("ab");
		expect(events.join(",")).to.equal("a");
		events.clear();
		expect(classify("b")).to.equal("ab");
		expect(events.join(",")).to.equal("a,b");
		events.clear();
		expect(classify("missing")).to.equal("default");
		expect(events.join(",")).to.equal("a,b,c");
	});

	it("should share declarations between default and the cases after it", () => {
		function classify(value: string) {
			let read: (() => string) | undefined;
			switch (value) {
				default:
					let name: string | undefined = "default";
					read = () => later;
				case "a":
					const later = `${name}!`;
					return read ? read() : later;
			}
		}

		expect(classify("missing")).to.equal("default!");
	});

	it("should compare the operand before default declarations that shadow it", () => {
		function classify(value: string) {
			const operand = value;
			switch (operand) {
				case "a":
					return "a";
				default:
					let operand: string | undefined = "default";
				case "b":
					return operand;
			}
		}

		expect(classify("a")).to.equal("a");
		expect(classify("missing")).to.equal("default");
	});

	it("should fall through from an empty default into the case after it", () => {
		function classify(value: string) {
			switch (value) {
				case "a":
					return "a";
				default:
				case "b":
					return "b";
			}
		}

		expect(classify("a")).to.equal("a");
		expect(classify("b")).to.equal("b");
		expect(classify("missing")).to.equal("b");
	});

	it("should not fall through from a braced clause that ends with a comment", () => {
		function classify(value: number) {
			switch (value) {
				case 1: {
					return "one";
					// one
				}
				default: {
					return "default";
					// default
				}
				case 2:
					return "two";
			}
		}

		expect(classify(1)).to.equal("one");
		expect(classify(2)).to.equal("two");
		expect(classify(3)).to.equal("default");
	});

	it("should preserve the operand when a shared case declaration shadows it", () => {
		function classify(value: string) {
			switch (value) {
				case "a":
					let value: string | undefined = "inner";
				case "b":
					return value;
				default:
					return "missing";
			}
		}

		expect(classify("a")).to.equal("inner");
		expect(classify("missing")).to.equal("missing");
	});

	it("should support switch statements with remaining empty conditions", () => {
		function bar(s: string) {
			switch (s) {
				case "a":
					return 1;
				case "b":
				case "c":
			}
			return 2;
		}

		expect(bar("a")).to.equal(1);
		expect(bar("b")).to.equal(2);
		expect(bar("c")).to.equal(2);
		expect(bar("d")).to.equal(2);
	});

	it("should support switch statements with context", () => {
		function bar(n: number) {
			let x = 1;
			switch (n) {
				case x++:
					return -1;
				case x++:
					return -2;
			}
			return 0;
		}

		expect(bar(1)).to.equal(-1);
		expect(bar(2)).to.equal(-2);
		expect(bar(3)).to.equal(0);
	});

	it("should support switch statements with fallthrough and context", () => {
		function bar(n: number) {
			let x = 1;
			switch (n) {
				case x++:
				case x++:
					return -2;
			}
			return 0;
		}

		expect(bar(1)).to.equal(-2);
		expect(bar(2)).to.equal(-2);
		expect(bar(3)).to.equal(0);
	});

	it("should support switch statements with preceding statements", () => {
		function bar(n: number) {
			let x = 1;
			switch (++n) {
				case x++:
				case x++:
				case x++:
				case x++:
					return -2;
			}
			return 0;
		}

		expect(bar(0)).to.equal(-2);
		expect(bar(1)).to.equal(-2);
		expect(bar(2)).to.equal(-2);
		expect(bar(3)).to.equal(-2);
		expect(bar(4)).to.equal(0);
	});

	it("should support switch statements with a boolean value", () => {
		function foo(n: number) {
			switch (true) {
				case n >= 10:
					return 10;
				case n >= 5:
					return 5;
				case n >= 0:
					return 0;
			}
		}

		expect(foo(10)).to.equal(10);
		expect(foo(7)).to.equal(5);
		expect(foo(5)).to.equal(5);
		expect(foo(3)).to.equal(0);
		expect(foo(0)).to.equal(0);
	});
};

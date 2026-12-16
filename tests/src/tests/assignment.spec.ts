export = () => {
	it("should support logical null coalescing assignment statement", () => {
		let x: boolean | undefined;
		x ??= true;
		expect(x).to.equal(true);
	});

	it("should support logical or assignment statement", () => {
		let x = false;
		x ||= true;
		expect(x).to.equal(true);
	});

	it("should support logical and assignment statement", () => {
		let x = true;
		x &&= false;
		expect(x).to.equal(false);
	});

	it("should support logical null coalescing assignment expression", () => {
		let x: boolean | undefined;
		expect((x ??= true)).to.equal(true);
		expect(x).to.equal(true);
	});

	it("should support logical or assignment expression", () => {
		let x = false;
		expect((x ||= true)).to.equal(true);
		expect(x).to.equal(true);
	});

	it("should support logical and assignment expression", () => {
		let x = true;
		expect((x &&= false)).to.equal(false);
		expect(x).to.equal(false);
	});

	it("should keep the original logical assignment receiver when the RHS rebinds it", () => {
		const first = [0];
		const second = [2];
		let ref = first;
		let i = 0;
		function rhs() {
			ref = second;
			return 5;
		}

		ref[i++] ||= rhs();
		expect(first[0]).to.equal(5);
		expect(second[0]).to.equal(2);
		expect(i).to.equal(1);
		expect(ref).to.equal(second);

		ref = first;
		expect((ref[0] &&= rhs() + 1)).to.equal(6);
		expect(first[0]).to.equal(6);
		expect(second[0]).to.equal(2);
	});

	it("should keep the original receiver when a callback rebinds a for initializer variable", () => {
		const first = [0];
		const second = [2];

		for (
			let ref = first,
				rhs = () => {
					ref = second;
					return 5;
				},
				result = (ref[0] ||= rhs());
			;
		) {
			expect(result).to.equal(5);
			expect(ref).to.equal(second);
			break;
		}

		expect(first[0]).to.equal(5);
		expect(second[0]).to.equal(2);
	});

	it("should keep the original key when a for initializer reassigns it", () => {
		const target: Record<string, number | undefined> = { second: 2 };

		for (let key = "first", initial = (target[key] ??= 1), result = (target[key] &&= ((key = "second"), 5)); ;) {
			expect(initial).to.equal(1);
			expect(result).to.equal(5);
			expect(key).to.equal("second");
			break;
		}

		expect(target.first).to.equal(5);
		expect(target.second).to.equal(2);
	});

	it("should keep the receiver and key across coalescing assignment prerequisites", () => {
		const first: Record<string, number | undefined> = {};
		const second = { other: 2 };
		let ref = first;
		let key = "value";

		const result = (ref[key] ??= ((ref = second), (key = "other"), 5));
		expect(result).to.equal(5);
		expect(first.value).to.equal(5);
		expect(second.other).to.equal(2);
		expect(key).to.equal("other");
	});

	it("should preserve the target across __index and return the value passed to __newindex", () => {
		const first: { value?: number } = {};
		const second = { value: 2 };
		let ref = first;
		let written = 0;
		setmetatable(first, {
			__index: () => {
				ref = second;
				return undefined;
			},
			__newindex: (_target, _key, value) => {
				written = value as number;
			},
		});

		expect((ref.value ??= 5)).to.equal(5);
		expect(written).to.equal(5);
		expect(second.value).to.equal(2);
	});

	it("should read once and skip RHS work and writes on short circuit", () => {
		let trace = "";
		const target = setmetatable({} as Record<string, number>, {
			__index: (_target, key) => {
				trace += "r";
				return key === "zero" ? 0 : 1;
			},
			__newindex: () => {
				trace += "w";
			},
		});
		function receiver() {
			trace += "b";
			return target;
		}
		function key() {
			trace += "k";
			return "value";
		}

		let calls = 0;
		expect((receiver()[key()] ||= ++calls)).to.equal(1);
		expect((target.zero ??= ++calls)).to.equal(0);
		target.zero &&= ++calls;

		expect(calls).to.equal(0);
		expect(trace).to.equal("bkrrr");
	});

	it("keeps the outer receiver and key when an inner logical assignment rebinds them", () => {
		const first: Record<string, boolean> = {};
		const second: Record<string, boolean> = {};
		let ref = first;
		let key = "a";
		const inner = { value: false };

		ref[key] ||= inner.value ||= ((ref = second), (key = "b"), true);
		expect(first.a).to.equal(true);
		expect(inner.value).to.equal(true);
		expect(second.b).to.equal(undefined);
	});
};

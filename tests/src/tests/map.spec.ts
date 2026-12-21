export = () => {
	it("should iterate with omitted keys and assignment patterns", () => {
		const map = new Map([["key", 42]]);
		let defaults = 0;
		for (const [, value = ++defaults] of map) {
			expect(value).to.equal(42);
		}
		expect(defaults).to.equal(0);

		let key = "";
		let value = 0;
		for ([key, value] of map) {
			expect(key).to.equal("key");
			expect(value).to.equal(42);
		}
		expect(key).to.equal("key");
		expect(value).to.equal(42);
	});

	it("should assign parenthesized for-of targets once per entry", () => {
		let key = 0;
		let index = 0;
		const values = new Array<number>();

		// prettier-ignore
		for ([(key), (values[index++])] of new Map([[1, 2]])) {
			expect(key).to.equal(1);
			expect(values[0]).to.equal(2);
		}
		expect(index).to.equal(1);
	});

	it("should preserve a destination across a wrapped for-of assignment in a callback", () => {
		const first: Array<string | number> = ["before"];
		const second: Array<string | number> = ["other"];
		let target = first;
		function fallback() {
			for ([target as typeof first] of new Map([[second, 0]])) {}
			return "fallback";
		}

		for ([, target[0] = fallback()] of string.gmatch("a", "(.)")) {}

		expect(first[0]).to.equal("fallback");
		expect(second[0]).to.equal("other");
		expect(target).to.equal(second);
	});

	it("should support map constructor", () => {
		const map = new Map([
			["foo", 1],
			["bar", 2],
			["baz", 3],
		]);
		expect(map.get("foo")).to.equal(1);
		expect(map.get("bar")).to.equal(2);
		expect(map.get("baz")).to.equal(3);
	});

	it("should support weak maps", () => {
		const map = new WeakMap<Instance, string>();
		const f = new Instance("Frame");
		map.set(f, "foo");
		expect(map.get(f)).to.equal("foo");
	});

	it("should support get and set", () => {
		const map = new Map<string, number>().set("a", 1).set("b", 2).set("c", 3);
		map.get("a");
		expect(map.get("a")).to.equal(1);
		expect(map.get("b")).to.equal(2);
		expect(map.get("c")).to.equal(3);
		expect(map.set("d", 4)).to.equal(map);
		map.set("e", 5);
		expect(map.get("e")).to.equal(5);
	});

	it("should support has", () => {
		const map = new Map<string, number>().set("a", 1).set("b", 2).set("c", 3);
		map.has("a");
		expect(map.has("a")).to.equal(true);
		expect(map.has("b")).to.equal(true);
		expect(map.has("c")).to.equal(true);
		expect(map.has("d")).to.equal(false);
	});

	it("should support delete", () => {
		const map = new Map<string, number>().set("a", 1).set("b", 2).set("c", 3);
		const hadA = map.delete("a");
		expect(hadA).to.equal(true);
		expect(map.get("a")).never.to.be.ok();
	});

	it("should support size", () => {
		const map = new Map<string, number>().set("a", 1).set("b", 2).set("c", 3);
		expect(map.size()).to.equal(3);
		map.delete("b");
		expect(map.size()).to.equal(2);
	});

	it("should support clear", () => {
		const map = new Map<string, number>().set("a", 1).set("b", 2).set("c", 3);
		expect(map.clear()).to.equal(undefined);
		expect(map.has("a")).to.equal(false);
		expect(map.has("b")).to.equal(false);
		expect(map.has("c")).to.equal(false);
		expect(map.get("a")).never.to.be.ok();
		expect(map.get("b")).never.to.be.ok();
		expect(map.get("c")).never.to.be.ok();
		expect(map.size()).to.equal(0);
	});

	it("should support forEach", () => {
		let hitA = 0;
		let hitB = 0;
		let hitC = 0;

		const map = new Map<string, number>().set("a", 1).set("b", 2).set("c", 3);

		const result = map.forEach((value, key, obj) => {
			if (key === "a" && value === 1) {
				hitA++;
			} else if (key === "b" && value === 2) {
				hitB++;
			} else if (key === "c" && value === 3) {
				hitC++;
			}
			expect(obj).to.equal(map);
		});

		expect(hitA).to.equal(1);
		expect(hitB).to.equal(1);
		expect(hitC).to.equal(1);
		expect(result).to.equal(undefined);
		map.forEach((value, key) => expect(map.get(key)).to.equal(value));
	});

	it("should support constructor parameters", () => {
		const arr: ReadonlyArray<[string, number]> = [
			["a", 1],
			["b", 2],
			["c", 3],
		];

		const map = new Map<string, number>([
			["a", 1],
			["b", 2],
			["c", 3],
		]);
		const map2 = new Map<string, number>(arr);

		function values<V extends defined>(map: Map<unknown, V>): Array<V> {
			const result = new Array<V>();
			for (const [, value] of map) {
				result.push(value);
			}
			return result;
		}

		{
			const a = values(map);
			expect(a.some(v => v === 1)).to.equal(true);
			expect(a.some(v => v === 2)).to.equal(true);
			expect(a.some(v => v === 3)).to.equal(true);
		}
		{
			const a = values(map2);
			expect(a.some(v => v === 1)).to.equal(true);
			expect(a.some(v => v === 2)).to.equal(true);
			expect(a.some(v => v === 3)).to.equal(true);
		}
	});

	it("should support isEmpty", () => {
		new Map<string, number>().isEmpty();
		const v = new Map<string, number>().isEmpty();
		const map = new Map<string, number>();
		map.isEmpty();
		const x = map.isEmpty();

		expect(v).to.equal(true);
		expect(map.set("Nope", 1).isEmpty()).to.equal(false);
	});

	// it("should support the spread operator on maps", () => {
	// 	expect(
	// 		[
	// 			...new Map([
	// 				["a", 97],
	// 				["b", 98],
	// 			]),
	// 			...new Map([
	// 				["c", 99],
	// 				["d", 100],
	// 			]),
	// 		].every(([l, n]) => l === string.char(n)),
	// 	).to.equal(true);
	// });

	it("should support the non-null assertion operator on maps", () => {
		const a = new Map<number, number>();
		let c: Map<number, number> | undefined;
		(c!!! = a!!!).set(1, 2);
		expect(a!.get(1)).to.equal(2);

		const b = new Map<string, Array<number>>([["a", [123]]]);
		expect(b.get("a")![0]).to.equal(123);
	});

	it("should support creating ReadonlyMaps", () => {
		const map = new ReadonlyMap([
			["foo", 1],
			["bar", 2],
			["baz", 3],
		]);
		expect(map.get("foo")).to.equal(1);
		expect(map.get("bar")).to.equal(2);
		expect(map.get("baz")).to.equal(3);
	});

	it("should support creating Maps with tuple calls", () => {
		function foo(): [number, string] {
			return [123, "abc"];
		}
		const map = new Map([foo()]);
		expect(map.get(123)).to.equal("abc");
	});

	it("should support delete with with Map constructor", () => {
		let count = 0;
		function foo<T>(input: T): T {
			count++;
			return input;
		}
		const wasRemoved = new Map([[foo("a"), foo("b")]]).delete("a");
		expect(wasRemoved).to.equal(true);
		expect(count).to.equal(2);
	});
};

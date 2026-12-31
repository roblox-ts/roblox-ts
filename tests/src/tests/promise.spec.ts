export = () => {
	it("should lower Promise.then to andThen", () => {
		const [success, value] = Promise.resolve(1)
			.then(value => value + 1)
			.await();

		expect(success).to.equal(true);
		expect(value).to.equal(2);
	});

	it("should forward async multiple returns and store ordinary tuples as one value", () => {
		type Pair = LuaTuple<[number, string]>;
		class Source {
			async read(): Promise<Pair> {
				return $tuple(7, "eight");
			}
		}

		const forward = async () => new Source().read();
		async function read() {
			const [a, b] = await forward();
			const saved = (await forward()) as [number, string];
			const row = await Promise.resolve<[number, string]>([7, "eight"]);
			expect(a).to.equal(saved[0]);
			expect(b).to.equal(row[1]);
			expect(saved[1]).to.equal("eight");
			return await forward();
		}

		async function pack(): Promise<[number, string]> {
			return await forward();
		}

		const [n, s] = read().expect();
		expect(pack().expect()[1]).to.equal("eight");
		expect(n).to.equal(7);
		expect(s).to.equal("eight");
	});

	it("should use one awaited value when a promise resolves with extra arguments", () => {
		const event = {
			Connect(callback: (first: number, second: number) => void) {
				callback(7, 99);
				return { Disconnect() {} };
			},
		} as unknown as RBXScriptSignal<(n: number, ...args: number[]) => void>;

		async function read() {
			const p = Promise.fromEvent(event);
			void (await p);
			expect(math.max(1, await p)).to.equal(7);
			expect(1 | (await p)).to.equal(7);
			expect([await p].size()).to.equal(1);
			expect(select("#", await Promise.resolve())).to.equal(1);
			return await p;
		}

		const fromCall = async () => Promise.fromEvent(event).expect();
		expect(math.max(1, fromCall().expect())).to.equal(7);
		expect(select("#", read().expect())).to.equal(1);
	});

	it("should handle a stored tuple or a promise of multiple values", () => {
		type Pair = LuaTuple<[number, number]>;
		async function read(value: Pair | Promise<Pair>): Promise<Pair> {
			const stored = await value;
			return stored;
		}

		const pair = () => $tuple(7, 8);
		expect(read(pair()).expect()[1]).to.equal(8);
		expect(read(read(pair())).expect()[1]).to.equal(8);
	});

	it("should adopt either promise without unpacking the promise itself", () => {
		const numbers = async () => $tuple(7, 8);
		const strings = async () => $tuple("seven", "eight");
		async function forward(p: Promise<LuaTuple<[number, number]>> | Promise<LuaTuple<[string, string]>>) {
			return p;
		}

		expect(forward(numbers()).expect()[1]).to.equal(8);
		expect(forward(strings()).expect()[1]).to.equal("eight");
	});

	it("should preserve zero returns, trailing nils and rejections across await", () => {
		const empty = async () => $tuple();
		const trailing = async () => $tuple(1, undefined);
		const fail = async (): Promise<LuaTuple<[number, string]>> => {
			throw "rejected";
		};

		async function read() {
			expect(select("#", ...(await empty()))).to.equal(0);
			expect(select("#", ...(await trailing()))).to.equal(2);
			return await fail();
		}

		const [ok, reason] = read().await();
		expect(ok).to.equal(false);
		expect(tostring(reason).find("rejected")[0] !== undefined).to.equal(true);
	});

	it("should preserve a promise after the first result and in a regular tuple", () => {
		const read = async () => $tuple(7, Promise.resolve("eight"));
		async function row(): Promise<[Promise<number>, string]> {
			return [Promise.resolve(7), "eight"];
		}

		const [n, p] = read().expect();
		expect(n).to.equal(7);
		expect(p.expect()).to.equal("eight");
		expect(row().expect()[0].expect()).to.equal(7);
	});

	it("should allow async function declarations", () => {
		async function foo() {
			return "foo";
		}

		async function bar() {
			return (await foo()) + "bar";
		}

		const [success, value] = bar().await();
		expect(success).to.equal(true);
		expect(value).to.equal("foobar");
	});

	it("should allow async function expressions", () => {
		const foo = async function () {
			return "foo";
		};

		const bar = async function () {
			return (await foo()) + "bar";
		};

		const [success, value] = bar().await();
		expect(success).to.equal(true);
		expect(value).to.equal("foobar");
	});

	it("should allow async arrow function expressions", () => {
		const foo = async () => "foo";
		const bar = async () => (await foo()) + "bar";
		const [success, value] = bar().await();
		expect(success).to.equal(true);
		expect(value).to.equal("foobar");
	});

	it("should allow async static class methods", () => {
		class X {
			static async foo() {
				return "foo";
			}

			static async bar() {
				return (await this.foo()) + "bar";
			}
		}
		const [success, value] = X.bar().await();
		expect(success).to.equal(true);
		expect(value).to.equal("foobar");
	});

	it("should not run code after cancellation", () => {
		let thread!: thread;

		const foo = async function () {
			thread = coroutine.running();
			coroutine.yield();
		};

		const promise = foo();
		promise.cancel();

		const [success] = promise.await();
		expect(success).to.equal(false);
		expect(coroutine.status(thread) === "dead").to.equal(true);
	});

	it("should allow async class methods", () => {
		class X {
			async foo() {
				return "foo";
			}

			async bar() {
				return (await this.foo()) + "bar";
			}
		}
		const [success, value] = new X().bar().await();
		expect(success).to.equal(true);
		expect(value).to.equal("foobar");
	});
};

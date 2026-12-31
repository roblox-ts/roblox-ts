/** @jsx createPair */
/** @jsxFrag Fragment */

function Fragment(): LuaTuple<[number, string]> {
	return $tuple(0, "fragment");
}

let calls = 0;
function createPair() {
	calls++;
	return $tuple(7, "second");
}

declare namespace createPair {
	namespace JSX {
		type Element = LuaTuple<[number, string]>;
		interface IntrinsicElements {
			pair: {};
		}
	}
}

export = () => {
	it("should preserve multiple returns from JSX factories", () => {
		calls = 0;
		const stored = <pair />;
		expect(stored[0]).to.equal(7);
		expect(stored[1]).to.equal("second");

		const widened = <pair /> as [number, string];
		expect(widened[1]).to.equal("second");
		const fragment = <></>;
		expect(fragment[0]).to.equal(7);
		expect(fragment[1]).to.equal("second");

		expect((<pair />)[1]).to.equal("second");
		const [a, b] = <pair></pair>;
		expect(a).to.equal(7);
		expect(b).to.equal("second");

		function forward(): LuaTuple<[number, string]> {
			return <pair />;
		}
		const [c, d] = forward();
		expect(c).to.equal(7);
		expect(d).to.equal("second");

		<pair />;
		expect(calls).to.equal(7);
	});
};

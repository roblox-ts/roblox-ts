/** @jsx createPair */

namespace Single {
	function createPair(): [number, string] {
		return [7, "second"];
	}

	declare namespace createPair {
		namespace JSX {
			type Element = LuaTuple<[number, string]>;
			interface IntrinsicElements {
				pair: {};
			}
		}
	}

	export function read() {
		const stored = <pair />;
		return stored[1];
	}
}

namespace Multiple {
	function createPair(): LuaTuple<[undefined, string]> {
		return $tuple(undefined, "second");
	}

	declare namespace createPair {
		namespace JSX {
			type Element = [undefined, string];
			interface IntrinsicElements {
				pair: {};
			}
		}
	}

	export function read() {
		const stored = <pair />;
		return stored[1];
	}
}

export = () => {
	it("uses the actual JSX factory return convention at the expression site", () => {
		expect(Single.read()).to.equal("second");
		expect(Multiple.read()).to.equal("second");
	});
};

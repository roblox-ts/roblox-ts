/** @jsx React.createElement */
/** @jsxFrag Fragment */

interface Props {
	value: number;
}

function first(_tag: unknown, props: Props | undefined, child = 0) {
	return props ? props.value + child : 0;
}

function second() {
	return 99;
}

const Fragment = () => 0;
let React = { createElement: first };
declare namespace React {
	namespace JSX {
		type Element = number;
		interface IntrinsicElements {
			box: Props;
		}
	}
}

export = () => {
	it("selects the JSX factory before a prop changes it through an alias", () => {
		const alias = React;
		function swap() {
			alias.createElement = second;
			return 1;
		}

		let n = 2;
		const current = <box value={swap()}>{n++}</box>;
		const following = <box value={0} />;
		React.createElement = first;

		expect(current).to.equal(3);
		expect(following).to.equal(99);
		expect(n).to.equal(3);
	});

	it("selects the fragment factory before evaluating children", () => {
		let n = 2;
		function swap() {
			React.createElement = second;
			return 1;
		}

		const element = <>{swap() === n++}</>;
		React.createElement = first;
		expect(element).to.equal(0);
		expect(n).to.equal(3);
	});

	it("reads a factory provided by __index before incrementing the child", () => {
		let n = 2;
		const original = React;
		React = setmetatable({} as typeof React, { __index: () => (n === 2 ? first : second) });
		const element = <box value={1}>{n++}</box>;
		React = original;

		expect(element).to.equal(3);
		expect(n).to.equal(3);
	});
};

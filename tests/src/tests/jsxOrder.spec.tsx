/** @jsx createElement */

interface Props {
	value: number;
	boost?: number;
}

function createElement(tag: unknown, props: Props, child?: number) {
	return { tag, props, child };
}

declare namespace createElement {
	namespace JSX {
		type Element = ReturnType<typeof createElement>;
		interface IntrinsicElements {
			box: Props;
		}
	}
}

export = () => {
	it("reads props before a child updates the same binding", () => {
		const scores = [1, 3];
		let n = 1;
		const element = <box value={scores.indexOf(n)}>{n++}</box>;

		expect(element.props.value).to.equal(0);
		expect(element.child).to.equal(1);
		expect(n).to.equal(2);
	});

	it("runs a prop call before capturing a child operand", () => {
		let n = 1;
		function step() {
			return n++;
		}

		const element = <box value={step()}>{n | step()}</box>;

		expect(element.props.value).to.equal(1);
		expect(element.child).to.equal(2);
		expect(n).to.equal(3);
	});

	it("evaluates earlier attributes before a spread", () => {
		let n = 1;
		const element = <box value={n} {...{ boost: n++ }} />;

		expect(element.props.value).to.equal(1);
		expect(element.props.boost).to.equal(1);
		expect(n).to.equal(2);
	});

	it("clones a single spread once and clears its metatable", () => {
		class Options {
			value = 5;
		}

		const props = new Options();
		let calls = 0;
		function getProps() {
			calls++;
			return props;
		}

		const element = <box {...getProps()} />;
		expect(calls).to.equal(1);
		expect(element.props.value).to.equal(5);
		expect(element.props === props).to.equal(false);
		expect(getmetatable(element.props)).to.equal(undefined);
	});

	it("selects the component before props change it", () => {
		const First = (props: Props) => <box value={props.value} />;
		const Second = (props: Props) => <box value={props.value + 1} />;
		let Active = First;
		const panels = { Active };
		let n = 1;

		function change() {
			Active = Second;
			panels.Active = Second;
			return n;
		}

		const element = <Active value={change()} boost={n++} />;
		expect(element.tag).to.equal(First);
		expect(Active).to.equal(Second);

		panels.Active = First;
		const nested = <panels.Active value={change()}>{n++}</panels.Active>;
		expect(nested.tag).to.equal(First);
		expect(panels.Active).to.equal(Second);
	});
};

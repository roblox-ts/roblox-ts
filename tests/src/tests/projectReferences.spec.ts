import { add } from "../../projects/common/src/native";
import config from "../../projects/external/config.json";
import { add as addExternal } from "../../projects/external/helper";
import { value as nestedValue } from "../../projects/external/nested";
import { accumulate, common, Counter, NamedCounter } from "../../projects/shared/src";
import type { Named } from "../../projects/shared/src";

export = () => {
	it("loads JSON and handwritten Luau outside the source roots through Rojo", () => {
		expect(config.value).to.equal(4);
		expect(addExternal(config.value)).to.equal(9);
		expect(nestedValue).to.equal(42);
		expect(addFromReference(config.value)).to.equal(9);
	});

	it("runs a transitive project reference and preserves class identity", () => {
		const counter = new NamedCounter();
		const named: Named = counter;

		expect(named.name).to.equal("shared");
		expect(counter instanceof Counter).to.equal(true);
		expect(counter instanceof common.Counter).to.equal(true);
		expect(counter.increment()).to.equal(1);
		expect(add(4, 5)).to.equal(9);
	});

	it("observes mutable dependency exports and callback order", () => {
		const before = common.total;
		const results = new Array<number>();

		accumulate([2, 3], value => results.push(value));

		expect(results[0]).to.equal(before + 2);
		expect(results[1]).to.equal(before + 5);
		expect(common.total).to.equal(before + 5);
	});
};
import { add as addFromReference } from "../../projects/common/src/external";

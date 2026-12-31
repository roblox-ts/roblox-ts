import { errors, getDiagnosticId } from "Shared/diagnostics";
import { DiagnosticError } from "Shared/errors/DiagnosticError";

import { createTestProject } from "./createTestProject";

it("allows narrowed generic operands", () => {
	const output = createTestProject().compileSource(`
		function example<T extends number | "unset">(n: T) {
			if (n === "unset") return;
			const negated = -n;
			const inverted = ~n;
			const parenthesized = -(n);
			return [negated, inverted, parenthesized];
		}
	`);

	expect(output).toMatchSnapshot();
});

it("rejects unnarrowed generic operands", () => {
	expect.assertions(2);

	try {
		createTestProject().compileSource(`
			function example<T extends number | "unset">(n: T) {
				const negated = -n;
				const inverted = ~n;
				return [negated, inverted];
			}
		`);
	} catch (error) {
		expect(error).toBeInstanceOf(DiagnosticError);
		if (error instanceof DiagnosticError) {
			expect(error.diagnostics.map(getDiagnosticId)).toEqual([
				errors.noNonNumberUnaryMinus.id,
				errors.noNonNumberBitwiseNot.id,
			]);
		}
	}
});

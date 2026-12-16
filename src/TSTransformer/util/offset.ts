import luau from "@roblox-ts/luau-ast";
import { getLiteralNumberValue } from "TSTransformer/util/getLiteralNumberValue";

export function offset(expression: luau.Expression, value: number) {
	if (value === 0) {
		return expression;
	}

	// fold array[index - 1 + 1] to array[index] without rounding the adjustment into a fractional or large literal
	if (luau.isBinaryExpression(expression) && (expression.operator === "+" || expression.operator === "-")) {
		const rightValue = getLiteralNumberValue(expression.right);
		if (rightValue !== undefined && Number.isSafeInteger(rightValue)) {
			const newRightValue = rightValue + value * (expression.operator === "-" ? -1 : 1);
			if (newRightValue === 0) {
				return expression.left;
			} else {
				return luau.binary(expression.left, expression.operator, luau.number(newRightValue));
			}
		}
	}

	const literalValue = getLiteralNumberValue(expression);
	if (literalValue !== undefined) {
		return luau.number(literalValue + value);
	} else {
		return luau.binary(expression, value > 0 ? "+" : "-", luau.number(Math.abs(value)));
	}
}

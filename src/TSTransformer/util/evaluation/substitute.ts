import luau from "@roblox-ts/luau-ast";
import { convertToIndexableExpression } from "TSTransformer/util/convertToIndexableExpression";
import { getLiteralNumberValue } from "TSTransformer/util/getLiteralNumberValue";
import { offset } from "TSTransformer/util/offset";

export function substitute<T extends luau.Node>(node: T, replacements: ReadonlyMap<number, luau.Expression>): T {
	if (luau.isTemporaryIdentifier(node)) {
		const replacement = replacements.get(node.id);
		if (replacement) {
			return { ...replacement, parent: undefined } as T;
		}
	}

	// recover one-based index folding only for replaced operands, leaving arithmetic in binding defaults intact
	if (
		luau.isBinaryExpression(node) &&
		node.operator === "+" &&
		luau.isTemporaryIdentifier(node.left) &&
		replacements.has(node.left.id) &&
		getLiteralNumberValue(node.right) === 1
	) {
		return offset(substitute(node.left, replacements), 1) as T;
	}

	const fields: Record<string | symbol, unknown> = { ...node };
	delete fields.parent;
	for (const [key, value] of Object.entries(fields)) {
		if (luau.isNode(value)) {
			fields[key] = substitute(value, replacements);
		} else if (luau.list.isList(value)) {
			const lastArgument = luau.isCall(node) ? node.args.tail?.value : undefined;
			const children = luau.list.mapToArray(value, child => {
				const result = substitute(child, replacements);
				// inlining a call as the last argument must still pass exactly one value
				if (child === lastArgument && !luau.isCall(child) && luau.isCall(result)) {
					return luau.create(luau.SyntaxKind.ParenthesizedExpression, { expression: result });
				}
				return result;
			});
			fields[key] = luau.list.make(...children);
		}
	}
	const updated = luau.create(node.kind, fields as never) as T;
	// substitution can turn an indexable reference into a call/literal/conditional
	if (luau.isPropertyAccessExpression(updated) || luau.isComputedIndexExpression(updated) || luau.isCall(updated)) {
		updated.expression = convertToIndexableExpression(updated.expression as luau.Expression);
	}
	return updated;
}

import luau from "@roblox-ts/luau-ast";
import { getTupleCall } from "TSTransformer/util/wrapReturnIfLuaTuple";

export function wrapExpressionStatement(node: luau.Expression): luau.List<luau.Statement> {
	node = getTupleCall(node) ?? node;
	if (luau.isTemporaryIdentifier(node) || luau.isNone(node)) {
		return luau.list.make();
	} else if (luau.isCall(node)) {
		return luau.list.make(luau.create(luau.SyntaxKind.CallStatement, { expression: node }));
	} else {
		return luau.list.make(
			luau.create(luau.SyntaxKind.VariableDeclaration, {
				left: luau.tempId(),
				right: node,
			}),
		);
	}
}

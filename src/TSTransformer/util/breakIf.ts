import luau from "@roblox-ts/luau-ast";

export function breakIf(condition: luau.Expression) {
	return luau.create(luau.SyntaxKind.IfStatement, {
		condition,
		statements: luau.list.make(luau.create(luau.SyntaxKind.BreakStatement, {})),
		elseBody: luau.list.make(),
	});
}

import luau from "@roblox-ts/luau-ast";
import { TransformState } from "TSTransformer";
import { getAncestor } from "TSTransformer/util/traversal";
import ts from "typescript";

// a `continue` for the closest Luau loop around `node`, preceded by that loop's finalizers
export function createContinueStatements(state: TransformState, node: ts.Node) {
	// `switch` also lowers to a Luau loop
	const loop = getAncestor(
		node,
		ancestor => ts.isIterationStatement(ancestor, false) || ts.isSwitchStatement(ancestor),
	);
	const finalizers = loop && state.loopFinalizers.get(loop);

	const statements = finalizers ? luau.list.clone(finalizers) : luau.list.make<luau.Statement>();
	luau.list.push(statements, luau.create(luau.SyntaxKind.ContinueStatement, {}));
	return statements;
}

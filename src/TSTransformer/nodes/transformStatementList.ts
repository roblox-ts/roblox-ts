import luau from "@roblox-ts/luau-ast";
import { TransformState } from "TSTransformer";
import { transformStatement } from "TSTransformer/nodes/statements/transformStatement";
import { createHoistDeclaration } from "TSTransformer/util/createHoistDeclaration";
import ts from "typescript";

function getLastToken(parent: ts.Node | undefined, statements: ReadonlyArray<ts.Statement>) {
	if (statements.length > 0) {
		const lastStatement = statements[statements.length - 1];
		const lastToken = lastStatement.parent.getLastToken();
		if (lastToken && !ts.isNodeDescendantOf(lastToken, lastStatement)) {
			return lastToken;
		}
	} else if (parent) {
		// if statements is empty, there still might be an `EOF` or `}` token to look for
		return parent.getLastToken();
	}
}

/**
 * Convert a ts.Statement array into a luau.list<...> tree
 * @param state The current state of the transformation.
 * @param statements The statements to transform into a `luau.list<...>`.
 * @param exportInfo Information about exporting.
 */
export function transformStatementList(
	state: TransformState,
	parent: ts.Node | undefined,
	statements: ReadonlyArray<ts.Statement>,
	exportInfo?: {
		id: luau.AnyIdentifier;
		mapping: Map<ts.Statement, Array<string>>;
	},
) {
	// make a new Luau tree
	const result = luau.list.make<luau.Statement>();

	// iterate through each statement in the `statements` array
	for (const statement of statements) {
		const transformedStatements = transformStatement(state, statement);
		const hoistDeclaration = createHoistDeclaration(state, statement);
		const exportNames = exportInfo?.mapping.get(statement);

		if (state.compilerOptions.removeComments !== true) {
			const emits =
				!luau.list.isEmpty(transformedStatements) || hoistDeclaration !== undefined || !!exportNames?.length;
			luau.list.pushList(result, state.getLeadingComments(statement, emits));
		}

		if (hoistDeclaration) {
			luau.list.push(result, hoistDeclaration);
		}

		luau.list.pushList(result, transformedStatements);

		const lastStatement = transformedStatements.tail?.value;
		if (lastStatement && luau.isFinalStatement(lastStatement)) {
			break;
		}

		// namespace export handling
		if (exportInfo && exportNames) {
			for (const exportName of exportNames) {
				luau.list.push(
					result,
					luau.create(luau.SyntaxKind.Assignment, {
						left: luau.property(exportInfo.id, exportName),
						operator: "=",
						right: luau.id(exportName),
					}),
				);
			}
		}
	}

	if (state.compilerOptions.removeComments !== true) {
		const lastToken = getLastToken(parent, statements);
		if (lastToken) {
			luau.list.pushList(result, state.getLeadingComments(lastToken));
		}
	}

	return result;
}

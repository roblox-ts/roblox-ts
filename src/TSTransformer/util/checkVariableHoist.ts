import { assert } from "Shared/util/assert";
import { getOrSetDefault } from "Shared/util/getOrSetDefault";
import { TransformState } from "TSTransformer/classes/TransformState";
import { getAncestor, isAncestorOf } from "TSTransformer/util/traversal";
import ts from "typescript";

export function checkVariableHoist(state: TransformState, node: ts.Identifier, symbol: ts.Symbol) {
	const statement = getAncestor(node, ts.isStatement);
	assert(statement);

	// only bindings lowered to locals need a declaration; native iteration variables are already in scope
	if (ts.isForOfStatement(statement)) {
		if (state.isHoisted.get(symbol)) {
			getOrSetDefault(state.hoistsByStatement, statement.initializer, () => []).push(node);
		} else {
			state.isHoisted.set(symbol, false);
		}
		return;
	}

	const caseClause = statement.parent;
	if (state.isHoisted.has(symbol) || !ts.isCaseClause(caseClause)) {
		return;
	}
	const caseBlock = caseClause.parent;

	const isUsedOutsideOfCaseClause =
		ts.FindAllReferences.Core.eachSymbolReferenceInFile(
			node,
			state.typeChecker,
			node.getSourceFile(),
			token => {
				if (!isAncestorOf(caseClause, token)) {
					return true;
				}
			},
			caseBlock,
		) === true;

	if (isUsedOutsideOfCaseClause) {
		getOrSetDefault(state.hoistsByStatement, statement.parent, () => new Array<ts.Identifier>()).push(node);
		state.isHoisted.set(symbol, true);
	}
}

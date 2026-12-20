import luau from "@roblox-ts/luau-ast";
import { errors } from "Shared/diagnostics";
import { assert } from "Shared/util/assert";
import { SYMBOL_NAMES, TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformArrayAssignmentPattern } from "TSTransformer/nodes/binding/transformArrayAssignmentPattern";
import { transformBindingName } from "TSTransformer/nodes/binding/transformBindingName";
import { transformObjectAssignmentPattern } from "TSTransformer/nodes/binding/transformObjectAssignmentPattern";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { transformInitializer } from "TSTransformer/nodes/transformInitializer";
import { transformStatementList } from "TSTransformer/nodes/transformStatementList";
import { transformWritableExpression } from "TSTransformer/nodes/transformWritable";
import { arrayLikeExpressionContainsSpread } from "TSTransformer/util/arrayLikeExpressionContainsSpread";
import { convertToIndexableExpression } from "TSTransformer/util/convertToIndexableExpression";
import { ensureTransformOrder } from "TSTransformer/util/ensureTransformOrder";
import { getLiteralNumberValue } from "TSTransformer/util/getLiteralNumberValue";
import { getStatements } from "TSTransformer/util/getStatements";
import { skipDownwards } from "TSTransformer/util/traversal";
import {
	getFirstDefinedSymbol,
	isArrayType,
	isDefinitelyType,
	isGeneratorType,
	isIterableFunctionLuaTupleType,
	isIterableFunctionType,
	isIterableType,
	isMapType,
	isSetType,
	isSharedTableType,
	isStringType,
} from "TSTransformer/util/types";
import { validateIdentifier } from "TSTransformer/util/validateIdentifier";
import { valueToIdStr } from "TSTransformer/util/valueToIdStr";
import ts from "typescript";

function transformForInitializerExpression(
	state: TransformState,
	initializer: ts.Expression,
	initializers: luau.List<luau.Statement>,
	value: luau.Expression,
) {
	const prereqs = new Prereqs();
	if (ts.isArrayLiteralExpression(initializer)) {
		const parentId = prereqs.pushToVarIfNonId(value, "binding");
		transformArrayAssignmentPattern(state, prereqs, initializer, parentId);
	} else if (ts.isObjectLiteralExpression(initializer)) {
		const parentId = prereqs.pushToVarIfNonId(value, "binding");
		transformObjectAssignmentPattern(state, prereqs, initializer, parentId);
	} else {
		const expression = transformWritableExpression(state, prereqs, initializer, false);
		prereqs.push(
			luau.create(luau.SyntaxKind.Assignment, {
				left: expression,
				operator: "=",
				right: value,
			}),
		);
	}
	luau.list.pushList(initializers, prereqs.statements);
}

function transformForInitializer(
	state: TransformState,
	initializer: ts.ForInitializer,
	initializers: luau.List<luau.Statement>,
) {
	if (ts.isVariableDeclarationList(initializer)) {
		return transformBindingName(state, initializer.declarations[0].name, initializers);
	}

	const isPattern = ts.isArrayLiteralExpression(initializer) || ts.isObjectLiteralExpression(initializer);
	const valueId = luau.tempId(isPattern ? "binding" : "v");
	transformForInitializerExpression(state, initializer, initializers, valueId);
	return valueId;
}

function tryInlinePattern(
	state: TransformState,
	initializer: ts.ForInitializer,
	initializers: luau.List<luau.Statement>,
) {
	const pattern = ts.isVariableDeclarationList(initializer) ? initializer.declarations[0].name : initializer;
	if (
		!(ts.isArrayBindingPattern(pattern) || ts.isArrayLiteralExpression(pattern)) ||
		arrayLikeExpressionContainsSpread(pattern)
	) {
		return undefined;
	}

	const ids = luau.list.make<luau.AnyIdentifier>();
	const bindings = new Prereqs();
	for (let element of pattern.elements) {
		if (ts.isOmittedExpression(element)) {
			luau.list.push(ids, luau.tempId());
		} else if (ts.isBindingElement(element)) {
			const id = transformBindingName(state, element.name, bindings.statements);
			if (element.initializer) {
				bindings.push(transformInitializer(state, id, element.initializer));
			}
			luau.list.push(ids, id);
		} else {
			let fallback: ts.Expression | undefined;
			if (ts.isBinaryExpression(element)) {
				fallback = skipDownwards(element.right);
				element = skipDownwards(element.left);
			}

			const value = luau.tempId("binding");
			if (
				ts.isIdentifier(element) ||
				ts.isElementAccessExpression(element) ||
				ts.isPropertyAccessExpression(element)
			) {
				const left = transformWritableExpression(state, bindings, element, fallback !== undefined);
				bindings.push(luau.create(luau.SyntaxKind.Assignment, { left, operator: "=", right: value }));
				if (fallback) {
					bindings.push(transformInitializer(state, left, fallback));
				}
			} else {
				if (fallback) {
					bindings.push(transformInitializer(state, value, fallback));
				}
				if (ts.isArrayLiteralExpression(element)) {
					transformArrayAssignmentPattern(state, bindings, element, value);
				} else {
					assert(ts.isObjectLiteralExpression(element), "Expected object assignment pattern");
					transformObjectAssignmentPattern(state, bindings, element, value);
				}
			}
			luau.list.push(ids, value);
		}
	}
	luau.list.pushList(initializers, bindings.statements);
	return ids;
}

function getFixedTupleIds(state: TransformState, type: ts.Type) {
	// an alias may hide the LuaTuple type arguments and a bounded generic may have no fixed width
	const result = type.getCallSignatures()[0].getReturnType();
	const tuple =
		result.isIntersection() &&
		result.types.find((part): part is ts.TupleTypeReference => state.typeChecker.isTupleType(part))?.target;
	if (!tuple || tuple.combinedFlags & ts.ElementFlags.Variable) {
		return undefined;
	}

	const labels = tuple.labeledElementDeclarations;
	assert(labels);
	return tuple.elementFlags.map((_, i) => {
		const label = labels[i];
		const name =
			label && ts.isIdentifier(label.name) && luau.isValidIdentifier(label.name.text)
				? label.name.text
				: "element";
		return luau.tempId(name);
	});
}

function breakIf(condition: luau.Expression) {
	return luau.create(luau.SyntaxKind.IfStatement, {
		condition,
		statements: luau.list.make(luau.create(luau.SyntaxKind.BreakStatement, {})),
		elseBody: luau.list.make(),
	});
}

function transformTupleWhileLoop(
	state: TransformState,
	prereqs: Prereqs,
	initializer: ts.ForInitializer,
	expression: luau.Expression,
	statements: luau.List<luau.Statement>,
) {
	const iterator = prereqs.pushToVar(expression, valueToIdStr(expression) || "iterFunc");
	const bindings = luau.list.make<luau.Statement>();
	const value = transformForInitializer(state, initializer, bindings);
	const first = luau.create(luau.SyntaxKind.ComputedIndexExpression, { expression: value, index: luau.number(1) });

	// a nil first return stops iteration before the assignment target or defaults run
	const body = luau.list.make<luau.Statement>(
		luau.create(luau.SyntaxKind.VariableDeclaration, { left: value, right: luau.array([luau.call(iterator)]) }),
		breakIf(luau.binary(first, "==", luau.nil())),
	);
	luau.list.pushList(body, bindings);
	luau.list.pushList(body, statements);
	prereqs.push(luau.create(luau.SyntaxKind.WhileStatement, { condition: luau.bool(true), statements: body }));
	return prereqs.statements;
}

function findRangeMacro(state: TransformState, node: ts.ForOfStatement): ts.CallExpression | undefined {
	const expression = skipDownwards(node.expression);
	if (ts.isCallExpression(expression)) {
		const symbol = getFirstDefinedSymbol(state, state.getType(expression.expression));
		if (symbol && symbol === state.services.macroManager.getSymbolOrThrow(SYMBOL_NAMES.$range)) {
			return expression;
		}
	}
}

export function transformForOfRangeMacro(
	state: TransformState,
	node: ts.ForOfStatement,
	macroCall: ts.CallExpression,
): luau.List<luau.Statement> {
	const result = luau.list.make<luau.Statement>();

	const statements = luau.list.make<luau.Statement>();
	const id = transformForInitializer(state, node.initializer, statements);

	const rangePrereqs = new Prereqs();
	const [start, end, step] = ensureTransformOrder(state, rangePrereqs, macroCall.arguments);
	luau.list.pushList(result, rangePrereqs.statements);

	luau.list.pushList(statements, transformStatementList(state, node.statement, getStatements(node.statement)));

	const stepNode = macroCall.arguments[2] && skipDownwards(macroCall.arguments[2]);
	const stepIsNegation =
		stepNode && ts.isPrefixUnaryExpression(stepNode) && stepNode.operator === ts.SyntaxKind.MinusToken;

	luau.list.push(
		result,
		luau.create(luau.SyntaxKind.NumericForStatement, {
			id,
			start,
			end,
			// a numeric for loop throws on a nil step, so dynamic steps fall back to 1
			// literals and numeric negations cannot produce nil
			step:
				step === undefined || getLiteralNumberValue(step) !== undefined || stepIsNegation
					? step
					: luau.binary(step, "or", luau.number(1)),
			statements,
		}),
	);

	return result;
}

export function transformForOfStatement(state: TransformState, node: ts.ForOfStatement): luau.List<luau.Statement> {
	if (node.awaitModifier) {
		DiagnosticService.addDiagnostic(errors.noAwaitForOf(node));
	}

	const { initializer } = node;
	if (ts.isVariableDeclarationList(initializer)) {
		const name = initializer.declarations[0].name;
		if (ts.isIdentifier(name)) {
			validateIdentifier(name);
		}
	}

	const rangeMacroCall = findRangeMacro(state, node);
	if (rangeMacroCall) {
		return transformForOfRangeMacro(state, node, rangeMacroCall);
	}

	const prereqs = new Prereqs();
	let expression = transformExpression(state, prereqs, node.expression);
	const type = state.getType(node.expression);
	const statements = transformStatementList(state, node.statement, getStatements(node.statement));
	const initializers = luau.list.make<luau.Statement>();

	// a derived value must be available before any nested bindings read it
	function bindValue(value: luau.Expression) {
		if (ts.isVariableDeclarationList(initializer)) {
			const bindings = luau.list.make<luau.Statement>();
			const left = transformBindingName(state, initializer.declarations[0].name, bindings);
			luau.list.push(initializers, luau.create(luau.SyntaxKind.VariableDeclaration, { left, right: value }));
			luau.list.pushList(initializers, bindings);
		} else {
			transformForInitializerExpression(state, initializer, initializers, value);
		}
	}

	function bindTuple(elements: Array<luau.TemporaryIdentifier>) {
		bindValue(luau.array(elements));
		return luau.list.make(...elements);
	}

	function bindSingle() {
		return transformForInitializer(state, initializer, initializers);
	}

	let ids: luau.List<luau.AnyIdentifier>;
	if (isDefinitelyType(type, isArrayType(state))) {
		ids = luau.list.make(luau.tempId(), bindSingle());
	} else if (isDefinitelyType(type, isSetType(state))) {
		ids = luau.list.make(bindSingle());
	} else if (isDefinitelyType(type, isMapType(state)) || isDefinitelyType(type, isSharedTableType(state))) {
		ids = tryInlinePattern(state, initializer, initializers) ?? bindTuple([luau.tempId("k"), luau.tempId("v")]);
	} else if (isDefinitelyType(type, isStringType)) {
		ids = luau.list.make(bindSingle());
		expression = luau.call(luau.globals.string.gmatch, [expression, luau.globals.utf8.charpattern]);
	} else if (isDefinitelyType(type, isIterableFunctionLuaTupleType(state))) {
		const inline = tryInlinePattern(state, initializer, initializers);
		if (inline) {
			ids = inline;
		} else {
			const elements = ts.isVariableDeclarationList(initializer) && getFixedTupleIds(state, type);
			if (!elements) {
				return transformTupleWhileLoop(state, prereqs, initializer, expression, statements);
			}
			ids = bindTuple(elements);
		}
	} else if (isDefinitelyType(type, isIterableFunctionType(state))) {
		ids = luau.list.make(bindSingle());
	} else if (isDefinitelyType(type, isGeneratorType(state))) {
		const result = luau.tempId("result");
		ids = luau.list.make(result);
		expression = luau.property(convertToIndexableExpression(expression), "next");
		luau.list.push(initializers, breakIf(luau.property(result, "done")));
		bindValue(luau.property(result, "value"));
	} else {
		if (isDefinitelyType(type, isIterableType(state))) {
			DiagnosticService.addDiagnostic(errors.noIterableIteration(node.expression));
		} else if (type.isUnion()) {
			DiagnosticService.addDiagnostic(errors.noMacroUnion(node.expression));
		} else {
			DiagnosticService.addDiagnostic(errors.noUnsupportedIteration(node.expression));
		}
		return prereqs.statements;
	}

	luau.list.unshiftList(statements, initializers);
	prereqs.push(luau.create(luau.SyntaxKind.ForStatement, { ids, expression, statements }));
	return prereqs.statements;
}

import luau from "@roblox-ts/luau-ast";
import { TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import {
	transformAssignmentPatternElement,
	transformAssignmentPatternTarget,
} from "TSTransformer/nodes/binding/transformAssignmentPatternElement";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { createInitializer } from "TSTransformer/nodes/transformInitializer";
import { transformWritableExpression } from "TSTransformer/nodes/transformWritable";
import {
	canDiscard,
	effectsCommute,
	EffectSummary,
	getEffects,
	getWriteEffects,
	isCaptured,
	isLateRead,
	joinEffects,
	NO_EFFECTS,
	UNKNOWN_EFFECTS,
} from "TSTransformer/util/evaluation/effects";
import { skipDownwards } from "TSTransformer/util/traversal";
import { wrapExpressionStatement } from "TSTransformer/util/wrapExpressionStatement";
import ts from "typescript";

function transformDestination(state: TransformState, element: ts.Expression, value: luau.Expression | undefined) {
	const before = new Prereqs();
	const after = new Prereqs();
	let binding: luau.TemporaryIdentifier | undefined;
	let skipValue: "omitted" | "default" | undefined = ts.isOmittedExpression(element) ? "omitted" : undefined;
	const valuePrereqs = new Prereqs();

	if (ts.isBinaryExpression(element)) {
		const fallbackPrereqs = new Prereqs();
		const fallback = transformExpression(state, fallbackPrereqs, skipDownwards(element.right));
		element = skipDownwards(element.left);

		if (value && luau.isSimplePrimitive(value)) {
			// a known nil runs its default at the destination, after earlier stores
			if (luau.isNilLiteral(value)) {
				transformAssignmentPatternElement(state, after, element, fallbackPrereqs, fallback);
				skipValue = "default";
			}
		} else if (
			value &&
			luau.isAnyIdentifier(value) &&
			luau.isSimplePrimitive(fallback) &&
			luau.list.isEmpty(fallbackPrereqs.statements)
		) {
			// a literal default can be selected while reading the RHS without re-evaluating a call
			value = luau.create(luau.SyntaxKind.IfExpression, {
				condition: luau.binary(value, "==", luau.nil()),
				expression: fallback,
				alternative: value,
			});
		} else {
			binding = luau.tempId("binding");
			valuePrereqs.push(createInitializer(binding, fallbackPrereqs, fallback));
		}
	}

	if (skipValue) {
		binding = luau.tempId();
	} else if (binding || ts.isArrayLiteralExpression(element) || ts.isObjectLiteralExpression(element)) {
		binding ??= luau.tempId("binding");
		transformAssignmentPatternTarget(state, after, element, valuePrereqs, binding);
	}

	const target = binding ?? transformWritableExpression(state, before, element, false);
	const address = joinEffects(
		getEffects(before.statements),
		luau.isAnyIdentifier(target) ? NO_EFFECTS : getEffects(target.expression),
		luau.isComputedIndexExpression(target) ? getEffects(target.index) : NO_EFFECTS,
	);
	return { before, target, binding, after, skipValue, address, value };
}

type Destination = ReturnType<typeof transformDestination>;

// a parallel assignment resolves all destinations before performing its member stores
function getParallelSetup(targets: ReadonlyArray<Destination>) {
	const setup = new EffectSummary();
	const stores = new EffectSummary();
	for (const { target, address, binding, skipValue } of targets) {
		if (skipValue === "omitted") {
			continue;
		}
		if (binding || !effectsCommute(address, stores)) {
			return undefined;
		}

		// Luau can set a local before an earlier __newindex handler observes it
		if (stores.writesHeap && luau.isAnyIdentifier(target) && isCaptured(target)) {
			return undefined;
		}

		setup.add(address);
		stores.add(getWriteEffects(target));
	}
	return setup;
}

function planValues(
	targets: ReadonlyArray<Destination>,
	expressions: ReadonlyArray<luau.Expression>,
	parallelSetup: EffectSummary | undefined,
) {
	const earlier = new EffectSummary();
	let priorMember = false;
	const values = expressions.map((source, i) => {
		const dest = targets[i];
		const expression = dest?.value ?? source;
		const effects = getEffects(expression);

		// a final call can supply multiple values across separate stores
		const count = dest && i === expressions.length - 1 && luau.isCall(expression) ? targets.length - i : 1;
		const discard = !dest || (dest.skipValue !== undefined && count === 1);
		let capture = false;
		let lateRead = false;

		if (dest && !parallelSetup) {
			earlier.add(dest.address);
			capture = count > 1 || !effectsCommute(effects, earlier);
			earlier.add(getWriteEffects(dest.target));
			earlier.add(getEffects(dest.after.statements));
		} else if (dest && parallelSetup) {
			// Luau protects direct reads in swaps, but a later RHS call can observe an early local store
			capture =
				!effectsCommute(effects, parallelSetup) ||
				(!isLateRead(expression) && !effectsCommute(effects, earlier));

			if (luau.isAnyIdentifier(dest.target)) {
				if (isCaptured(dest.target)) {
					earlier.add(getWriteEffects(dest.target));
				}
			} else {
				// a member store can read a local after earlier __newindex handlers
				lateRead = isLateRead(expression);
				capture ||= lateRead && priorMember && !effectsCommute(effects, UNKNOWN_EFFECTS);
				priorMember = true;
			}
		}
		return { expression, count, discard, effects, capture, lateRead };
	});

	// a capture moves ahead of all preceding values; a late read must also cross later inline calls
	const hoisted = new EffectSummary();
	const later = new EffectSummary();
	for (let i = values.length - 1; i >= 0; i--) {
		const value = values[i];
		value.capture = value.discard
			? !canDiscard(value.effects)
			: value.capture || !effectsCommute(value.effects, value.lateRead ? later : hoisted);
		if (value.capture) {
			hoisted.add(value.effects);
		}
		later.add(value.effects);
	}
	return values;
}

export function transformOptimizedArrayAssignmentPattern(
	state: TransformState,
	prereqs: Prereqs,
	assignmentPattern: ts.ArrayLiteralExpression,
	rhs: luau.Expression | luau.List<luau.Expression>,
) {
	const expressions = luau.list.isList(rhs) ? luau.list.toArray(rhs) : [rhs];
	const targets = assignmentPattern.elements.map((element, i) =>
		transformDestination(state, element, expressions[i]),
	);
	const parallelSetup = getParallelSetup(targets);
	const values = planValues(targets, expressions, parallelSetup);

	const rhsValues = values.flatMap(({ expression, count, discard, capture }, i) => {
		if (discard) {
			if (capture) {
				prereqs.pushList(wrapExpressionStatement(expression));
			}
			return [luau.nil()];
		}
		if (!capture) {
			return [expression];
		}

		const ids = Array.from({ length: count }, (_, offset) => targets[i + offset].binding ?? luau.tempId("binding"));
		prereqs.push(
			luau.create(luau.SyntaxKind.VariableDeclaration, { left: luau.list.make(...ids), right: expression }),
		);
		return ids;
	});

	if (parallelSetup) {
		const left = luau.list.make<luau.WritableExpression>();
		const right = luau.list.make<luau.Expression>();
		const spread = values.findIndex(value => value.count > 1 && !value.capture);
		for (const [i, { before, target, skipValue }] of targets.entries()) {
			// only an inline multiple return needs positional placeholders
			if (skipValue && (spread === -1 || i < spread)) {
				continue;
			}
			prereqs.pushList(before.statements);
			luau.list.push(left, target);
			if (spread === -1 || i <= spread) {
				luau.list.push(right, rhsValues[i] ?? luau.nil());
			}
		}
		if (!luau.list.isEmpty(left)) {
			prereqs.push(luau.create(luau.SyntaxKind.Assignment, { left, operator: "=", right }));
		}
		return;
	}

	for (const [index, { before, target, binding, after, skipValue }] of targets.entries()) {
		prereqs.pushList(before.statements);
		const right = rhsValues[index] ?? luau.nil();
		if (!binding) {
			prereqs.push(luau.create(luau.SyntaxKind.Assignment, { left: target, operator: "=", right }));
		} else if (!skipValue && binding !== right) {
			prereqs.push(luau.create(luau.SyntaxKind.VariableDeclaration, { left: binding, right }));
		}
		prereqs.pushList(after.statements);
	}
}

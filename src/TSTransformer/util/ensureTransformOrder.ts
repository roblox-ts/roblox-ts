import luau from "@roblox-ts/luau-ast";
import { TransformState } from "TSTransformer";
import { Prereqs } from "TSTransformer/classes/Prereqs";
import { transformExpression } from "TSTransformer/nodes/expressions/transformExpression";
import { effectsCommute, EffectSummary, getEffects, isLateRead } from "TSTransformer/util/evaluation/effects";
import ts from "typescript";

export function ensureTransformOrder(
	state: TransformState,
	prereqs: Prereqs,
	nodes: ReadonlyArray<ts.Expression>,
	transformer?: (state: TransformState, prereqs: Prereqs, node: ts.Expression) => luau.Expression,
): Array<luau.Expression>;
export function ensureTransformOrder<T extends ts.Node>(
	state: TransformState,
	prereqs: Prereqs,
	nodes: ReadonlyArray<T>,
	transformer: (state: TransformState, prereqs: Prereqs, node: T) => luau.Expression,
): Array<luau.Expression>;
export function ensureTransformOrder(
	state: TransformState,
	prereqs: Prereqs,
	nodes: ReadonlyArray<ts.Expression>,
	transformer: typeof transformExpression = transformExpression,
) {
	return transformOrdered(state, prereqs, nodes, transformer);
}

export function transformArguments(state: TransformState, prereqs: Prereqs, nodes: ReadonlyArray<ts.Expression>) {
	const effects = new EffectSummary();
	const args = transformOrdered(state, prereqs, nodes, transformExpression, effects);
	return { args, effects };
}

function transformOrdered(
	state: TransformState,
	prereqs: Prereqs,
	nodes: ReadonlyArray<ts.Expression>,
	transformer: typeof transformExpression,
	argumentEffects?: EffectSummary,
) {
	const expressionInfoList = nodes.map(node => {
		const expressionPrereqs = new Prereqs();
		const expression = transformer(state, expressionPrereqs, node);
		return { expression, prereqStatements: expressionPrereqs.statements };
	});
	const captures = new Array<boolean>(nodes.length).fill(false);
	// hoisted work crosses every earlier operand, but inline work only crosses
	// registers that Luau can read directly at the consuming instruction
	const hoisted = new EffectSummary();
	for (let i = expressionInfoList.length - 1; i >= 0; i--) {
		const { expression, prereqStatements } = expressionInfoList[i];
		const effects = getEffects(expression);
		captures[i] = !effectsCommute(effects, argumentEffects && isLateRead(expression) ? argumentEffects : hoisted);
		if (captures[i]) {
			hoisted.add(effects);
		}
		const prereqEffects = getEffects(prereqStatements);
		hoisted.add(prereqEffects);
		argumentEffects?.add(prereqEffects);
		argumentEffects?.add(effects);
	}
	const result = new Array<luau.Expression>();
	for (let i = 0; i < expressionInfoList.length; i++) {
		const { expression, prereqStatements } = expressionInfoList[i];
		prereqs.pushList(prereqStatements);

		if (captures[i]) {
			result.push(prereqs.pushToVar(expression, "exp"));
		} else {
			result.push(expression);
		}
	}
	return result;
}

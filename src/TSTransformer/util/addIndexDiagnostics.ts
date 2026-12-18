import { errors } from "Shared/diagnostics";
import { TransformState } from "TSTransformer";
import { DiagnosticService } from "TSTransformer/classes/DiagnosticService";
import { isMethod } from "TSTransformer/util/isMethod";
import { isValidMethodIndexWithoutCall } from "TSTransformer/util/isValidMethodIndexWithoutCall";
import { skipUpwards } from "TSTransformer/util/traversal";
import { getFirstDefinedSymbol, isLuaTupleType, isPossiblyType } from "TSTransformer/util/types";
import { getMemberType, hasSingleValueDeclaration } from "TSTransformer/util/validateLuaTuple";
import ts from "typescript";

function isLengthPropertyName(state: TransformState, node: ts.PropertyName): boolean {
	if (ts.isComputedPropertyName(node)) {
		const argumentType = state.getType(node.expression);
		return isPossiblyType(argumentType, type => type.isStringLiteral() && type.value === "length");
	}

	return (ts.isIdentifier(node) || ts.isStringLiteral(node)) && node.text === "length";
}

export function addIndexDiagnostics(
	state: TransformState,
	node: ts.PropertyAccessExpression | ts.ElementAccessExpression | ts.SignatureDeclarationBase | ts.PropertyName,
	memberType: ts.Type,
	receiverType: ts.Type,
) {
	// extracting a callback can erase its original return type from the emitted declaration
	const type = ts.isBindingElement(node.parent)
		? (getMemberType(state, receiverType, node) ?? state.getType(node.parent.name))
		: memberType;
	const symbol = getFirstDefinedSymbol(state, memberType);
	if (
		(symbol && state.services.macroManager.getPropertyCallMacro(symbol)) ||
		(!isValidMethodIndexWithoutCall(state, skipUpwards(node)) && isMethod(state, node))
	) {
		DiagnosticService.addDiagnostic(errors.noIndexWithoutCall(node));
	} else if (
		type
			.getNonNullableType()
			.getCallSignatures()
			.some(
				s =>
					s.target &&
					isLuaTupleType(state)(s.getReturnType()) &&
					hasSingleValueDeclaration(state, s, node, receiverType),
			)
	) {
		DiagnosticService.addDiagnostic(errors.noLuaTupleTypeArgument(node));
	}

	if (ts.isPrototypeAccess(node)) {
		DiagnosticService.addDiagnostic(errors.noPrototype(node));
	}

	if (isPossiblyType(receiverType, state.typeChecker.isTupleType)) {
		if (ts.isPropertyAccessExpression(node) && node.name.text === "length") {
			DiagnosticService.addDiagnostic(errors.noLengthIndexInTuples(node));
		}

		if (ts.isPropertyName(node) && isLengthPropertyName(state, node)) {
			DiagnosticService.addDiagnostic(errors.noLengthIndexInTuples(node));
		}

		if (ts.isElementAccessExpression(node)) {
			const argumentType = state.getType(node.argumentExpression);
			if (isPossiblyType(argumentType, type => type.isStringLiteral() && type.value === "length")) {
				DiagnosticService.addDiagnostic(errors.noLengthIndexInTuples(node));
			}
		}
	}
}

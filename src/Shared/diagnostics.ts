import { RbxPath } from "@roblox-ts/rojo-resolver";
import kleur from "kleur";
import { SourceFileWithTextRange } from "Shared/types";
import { createDiagnosticWithLocation } from "Shared/util/createDiagnosticWithLocation";
import { issue } from "Shared/util/createGithubLink";
import { createTextDiagnostic } from "Shared/util/createTextDiagnostic";
import ts from "typescript";

export type DiagnosticFactory<T extends Array<unknown> = []> = {
	(node: ts.Node | SourceFileWithTextRange, ...context: T): ts.DiagnosticWithLocation;
	id: number;
};

type DiagnosticContextFormatter<T extends Array<unknown> = []> = (...context: T) => Array<string | false>;

function suggestion(text: string) {
	return "Suggestion: " + kleur.yellow(text);
}

let id = 0;

/**
 * Returns a `DiagnosticFactory` that includes a function used to generate a readable message for the diagnostic.
 * @param messages The list of messages to include in the error report.
 */
function diagnostic(category: ts.DiagnosticCategory, ...messages: Array<string | false>): DiagnosticFactory {
	return diagnosticWithContext(category, undefined, ...messages);
}

/**
 * Returns a `DiagnosticFactory` that includes a function used to generate a readable message for the diagnostic.
 * The context is additonal data from the location where the diagnostic occurred that is used to generate dynamic
 * messages.
 * @param contextFormatter An optional function to format the context parameter for this diagnostic. The returned
 * formatted messages are displayed last in the diagnostic report.
 * @param messages The list of messages to include in the diagnostic report.
 */
function diagnosticWithContext<T extends Array<unknown> = []>(
	category: ts.DiagnosticCategory,
	contextFormatter?: DiagnosticContextFormatter<T>,
	...messages: Array<string | false>
): DiagnosticFactory<T> {
	const result = (node: ts.Node | SourceFileWithTextRange, ...context: T) => {
		if (
			category === ts.DiagnosticCategory.Error &&
			process.env.ROBLOX_TS_EXPECTED_DIAGNOSTIC_ID !== String(result.id)
		) {
			debugger;
		}

		const diagnosticMessages = contextFormatter ? [...messages, ...contextFormatter(...context)] : messages;
		return createDiagnosticWithLocation(
			result.id,
			diagnosticMessages.filter(v => v !== false).join("\n"),
			category,
			node,
		);
	};
	result.id = id++;
	return result;
}

function diagnosticText(category: ts.DiagnosticCategory, ...messages: Array<string | false>) {
	return createTextDiagnostic(messages.filter(v => v !== false).join("\n"), category);
}

function error(...messages: Array<string | false>): DiagnosticFactory {
	return diagnostic(ts.DiagnosticCategory.Error, ...messages);
}

function errorWithContext<T extends Array<unknown> = []>(
	contextFormatter: DiagnosticContextFormatter<T>,
	...messages: Array<string | false>
): DiagnosticFactory<T> {
	return diagnosticWithContext(ts.DiagnosticCategory.Error, contextFormatter, ...messages);
}

function errorText(...messages: Array<string>) {
	return diagnosticText(ts.DiagnosticCategory.Error, ...messages);
}

function warning(...messages: Array<string>): DiagnosticFactory {
	return diagnostic(ts.DiagnosticCategory.Warning, ...messages);
}

function warningText(...messages: Array<string>) {
	return diagnosticText(ts.DiagnosticCategory.Warning, ...messages);
}

export function getDiagnosticId(diagnostic: ts.Diagnostic): number {
	// id is added in createDiagnosticWithLocation
	return (diagnostic as unknown as { id: number }).id;
}

/**
 * Defines diagnostic error messages
 */
export const errors = {
	// reserved identifiers
	noInvalidIdentifier: error(
		"Invalid Luau identifier!",
		"Luau identifiers must start with a letter and only contain letters, numbers, and underscores.",
		"Reserved Luau keywords cannot be used as identifiers.",
	),
	noReservedIdentifier: error("Cannot use identifier reserved for compiler internal usage."),
	noReservedClassFields: error("Cannot use class field reserved for compiler internal usage."),
	noClassMetamethods: error("Metamethods cannot be used in class definitions!"),
	noLengthIndexInTuples: error("Cannot index member `length` in a tuple!", suggestion("Use .size() instead.")),

	// banned statements
	noForInStatement: error("for-in loop statements are not supported!"),
	noLabeledStatement: error("labels are not supported!"),
	noDebuggerStatement: error("`debugger` is not supported!"),

	// banned expressions
	noNullLiteral: error("`null` is not supported!", suggestion("Use `undefined` instead.")),
	noPrivateIdentifier: error("Private identifiers are not supported!"),
	noTypeOfExpression: error(
		"`typeof` operator is not supported!",
		suggestion("Use `typeIs(value, type)` or `typeOf(value)` instead."),
	),
	noRegex: error("Regular expressions are not supported!"),
	noBigInt: error("BigInt literals are not supported!"),

	// banned features
	noAny: error("Using values of type `any` is not supported!", suggestion("Use `unknown` instead.")),
	noVar: error("`var` keyword is not supported!", suggestion("Use `let` or `const` instead.")),
	noGetterSetter: error("Getters and Setters are not supported!", issue(457)),
	noAutoAccessorModifiers: error(
		"Getters and Setters are not supported!",
		"The `accessor` keyword requires generating get/set accessors",
		issue(457),
	),
	noEqualsEquals: error("operator `==` is not supported!", suggestion("Use `===` instead.")),
	noExclamationEquals: error("operator `!=` is not supported!", suggestion("Use `!==` instead.")),
	noEnumMerging: error("Enum merging is not supported!"),
	noNamespaceMerging: error("Namespace merging is not supported!"),
	noFunctionExpressionName: error("Function expression names are not supported!"),
	noPrecedingSpreadElement: error("Spread element must come last in a list of arguments!"),
	noExportAssignmentLet: error("Cannot use `export =` on a `let` variable!", suggestion("Use `const` instead.")),
	noGlobalThis: error("`globalThis` is not supported!"),
	noArguments: error("`arguments` is not supported!"),
	noPrototype: error("`prototype` is not supported!"),
	noRobloxSymbolInstanceof: error(
		"The `instanceof` operator can only be used on roblox-ts classes!",
		suggestion('Use `typeIs(myThing, "TypeToCheck") instead'),
	),
	noRestSpreadingOfRobloxTypes: error("Operator `...` is not allowed on Roblox types!"),
	noNonNumberStringRelationOperator: error("Relation operators can only be used on number or string types!"),
	noInstanceMethodCollisions: error("Static methods cannot use the same name as instance methods!"),
	noStaticMethodCollisions: error("Instance methods cannot use the same name as static methods!"),
	noUnaryPlus: error("Unary `+` is not supported!", suggestion("Use `tonumber(x)` instead.")),
	noNonNumberUnaryMinus: error("Unary `-` is only supported for number types!"),
	noAwaitForOf: error("`await` is not supported in for-of loops!"),
	noAsyncGeneratorFunctions: error("Async generator functions are not supported!"),
	noNonStringModuleSpecifier: error("Module specifiers must be a string literal."),
	noIterableIteration: error("Iterating on Iterable<T> is not supported! You must use a more specific type."),
	noUnsupportedIteration: error(
		"Cannot iterate over this type!",
		"roblox-ts needs a supported, specific iterable type to generate the correct iteration code.",
		suggestion("Use a supported type such as Array<T>, Set<T>, or Map<K, V>."),
	),
	noMixedTypeCall: error(
		"Attempted to call a function with mixed types! All definitions must either be a method or a callback.",
	),
	noUnstableThisType: error(
		"The generic this type can become void, changing whether a receiver is passed.",
		suggestion("Use this: void for callbacks, or constrain the receiver type to exclude void."),
	),
	noIndexWithoutCall: error(
		"Cannot index a method without calling it!",
		suggestion("Use the form `() => a.b()` instead of `a.b`."),
	),
	noCommentDirectives: error(
		"Usage of `@ts-ignore`, `@ts-expect-error`, and `@ts-nocheck` are not supported!",
		"roblox-ts needs type and symbol info to compile correctly.",
		suggestion("Consider using type assertions or `declare` statements."),
	),

	// macro methods
	noOptionalMacroCall: error(
		"Macro methods can not be optionally called!",
		suggestion("Macros always exist. Use a normal call."),
	),
	noConstructorMacroWithoutNew: error("Cannot index a constructor macro without using the `new` operator!"),
	noMacroExtends: error(
		"Cannot extend from a macro class!",
		suggestion("Store an instance of the macro class in a property."),
	),
	noMacroUnion: error("Macro cannot be applied to a union type!"),
	noMacroObjectSpread: error(
		"Macro classes cannot be used in an object spread!",
		suggestion("Did you mean to use an array spread? `[ ...exp ]`"),
	),
	noVarArgsMacroSpread: error("Macros which use variadic arguments do not support spread expressions!", issue(1149)),
	noRangeMacroOutsideForOf: error("$range() macro is only valid as an expression of a for-of loop!"),
	noTupleMacroOutsideReturn: error("$tuple() macro is only valid as an expression of a return statement!"),

	// import/export
	noModuleSpecifierFile: error("Could not find file for import. Did you forget to `npm install`?"),
	noInvalidScope: error("You can only use npm scopes that are listed in your typeRoots."),
	noUnscopedModule: error(
		"Cannot import a module without a scope!",
		"roblox-ts does not support importing regular npm packages.",
	),
	failedSymlinkResolve: errorWithContext(
		(nodeModulesPath: string, moduleFilename: string, virtualPath: string | undefined, relativePath: string) => [
			"Cannot resolve package entry point inside the project node_modules!",
			"Check the package main field and any package symlinks.",
			`Packages are expected to be installed under ${nodeModulesPath}`,
			`Package declarations resolved to ${moduleFilename}`,
			virtualPath ? `roblox-ts thinks it should be imported through this symlink: ${virtualPath}` : false,
			`The path from node_modules to the package would be ${relativePath}`,
		],
	),
	noNonModuleImport: error("Cannot import a non-ModuleScript!"),
	noIsolatedImport: error("Attempted to import a file inside of an isolated container from outside!"),
	noServerImport: error(
		"Cannot import a server file from a shared or client location!",
		suggestion("Move the file you want to import to a shared location."),
	),

	// jsx
	noPrecedingJsxSpreadElement: error("JSX spread expression must come last in children!"),

	// semantic
	expectedMethodGotFunction: error("Attempted to assign non-method where method was expected."),
	expectedFunctionGotMethod: error("Attempted to assign method where non-method was expected."),

	// files
	noRojoData: errorWithContext((path: string, isPackage: boolean) => [
		`Could not find Rojo data. There is no $path in your Rojo config that covers ${path}`,
		isPackage && suggestion(`Did you forget to add a custom npm scope to your default.project.json?`),
	]),
	noPackageImportWithoutScope: errorWithContext((path: string, rbxPath: RbxPath) => [
		`Imported package Roblox path is missing an npm scope!`,
		`Package path: ${path}`,
		`Roblox path: ${rbxPath.join(".")}`,
		suggestion(
			`You might need to update your "node_modules" in default.project.json to match:
"node_modules": {
	"$className": "Folder",
	"@rbxts": {
		"$path": "node_modules/@rbxts"
	}
}`,
		),
	]),
	incorrectFileName: (originalFileName: string, suggestedFileName: string, fullPath: string) =>
		errorText(
			`Incorrect file name: \`${originalFileName}\`!`,
			`Full path: ${fullPath}`,
			suggestion(`Change \`${originalFileName}\` to \`${suggestedFileName}\`.`),
		),
	rojoPathInSrc: (partitionPath: string, suggestedPath: string) =>
		errorText(
			`Invalid Rojo configuration. $path fields should be relative to out directory.`,
			suggestion(`Change the value of $path from "${partitionPath}" to "${suggestedPath}".`),
		),
	noLuaTupleTypeArgument: error(
		"This generic expects one value, but LuaTuple represents multiple returns.",
		suggestion(
			"Use an ordinary tuple type for stored data or constrain the type parameter to LuaTuple for multiple returns.",
		),
	),
	noLuaTupleCallback: error(
		"These signatures disagree on how a LuaTuple is passed or returned.",
		suggestion(
			"Use LuaTuple for multiple returns on both signatures, or return an ordinary tuple from a wrapper like (): [number, number] => pair().",
		),
	),
	noPromiseTupleWidening: error(
		"A Promise that resolves with multiple values cannot be used as a Promise of one table.",
		suggestion("Keep the LuaTuple result or use return await in an async function with an ordinary tuple result."),
	),
	noPromiseFirstLuaTuple: error(
		"A Promise cannot resolve with another Promise as the first value of a LuaTuple.",
		suggestion("Use an ordinary tuple to keep the inner Promise and the other values together."),
	),
	noMixedLuaTupleReturn: error(
		"A function cannot return both a LuaTuple and a single value.",
		suggestion(
			"Use an ordinary tuple for stored data, e.g. [number, number] | undefined, or put the union inside LuaTuple for multiple returns.",
		),
	),
	noMixedStringIndex: error(
		"Cannot index a type containing both strings and other types!",
		suggestion("Narrow the value to a string or a non-string type before indexing."),
	),
};

export const warnings = {
	truthyChange: (checksStr: string) => warning(`Value will be checked against ${checksStr}`),
	transformerNotFound: (name: string, err: unknown) =>
		warningText(
			`Transformer \`${name}\` was not found!`,
			"More info: " + err,
			suggestion("Did you forget to install the package?"),
		),
	runtimeLibUsedInReplicatedFirst: warning(
		"This statement would generate a call to the runtime library. The runtime library should not be used from ReplicatedFirst.",
	),
};

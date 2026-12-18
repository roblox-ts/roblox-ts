# Compiler Guide

Use the sections relevant to the behavior being changed. Test setup and regression conventions are in
[CONTRIBUTING.md](../CONTRIBUTING.md#running-tests).

## Pipeline and Entry Points

The pipeline is TypeScript source → TypeScript AST/type checker → Luau AST → rendered Luau.

- [CLI](../src/CLI/) handles argument parsing and terminal behavior. `cli.ts` loads commands;
  [commands/build.ts](../src/CLI/commands/build.ts) drives normal and watch builds. Shared compilation behavior belongs
  in Project.
- [Project](../src/Project/) handles configuration, program creation, plugins, Rojo/path resolution, copying, cleanup,
  and emission. Start with [compileFiles.ts](../src/Project/functions/compileFiles.ts).
  [VirtualProject](../src/Project/classes/VirtualProject.ts) and
  [VirtualFileSystem](../src/Project/classes/VirtualFileSystem.ts) support in-memory compilation for the playground
  and compiler snapshots; preserve this path alongside filesystem builds.
- For incremental builds and file lifecycle, inspect
  [setupProjectWatchProgram.ts](../src/Project/functions/setupProjectWatchProgram.ts),
  [createProgramFactory.ts](../src/Project/functions/createProgramFactory.ts), and
  [getChangedFilePaths.ts](../src/Project/functions/getChangedFilePaths.ts).
- [Syntax transforms](../src/TSTransformer/nodes/) lower TypeScript nodes.
  [transformSourceFile.ts](../src/TSTransformer/nodes/transformSourceFile.ts) handles module wrapping;
  [transformExpression.ts](../src/TSTransformer/nodes/expressions/transformExpression.ts) and
  [transformStatement.ts](../src/TSTransformer/nodes/statements/transformStatement.ts) dispatch by syntax kind.
  Binding, class, and JSX transforms have their own folders.
- [TransformState](../src/TSTransformer/classes/TransformState.ts) owns per-file context;
  [Prereqs](../src/TSTransformer/classes/Prereqs.ts) owns an explicit statement destination;
  [MultiTransformState](../src/TSTransformer/classes/MultiTransformState.ts) owns caches for one compilation;
  [MacroManager](../src/TSTransformer/classes/MacroManager.ts) binds macros to TypeScript symbols.
- [Macros](../src/TSTransformer/macros/) expand identifier, constructor, call, and property-call operations.
  [Transformer utilities](../src/TSTransformer/util/) share evaluation, type, truthiness, indexing, assignment,
  import, tuple, and string rules.
- [Shared](../src/Shared/) contains options, defaults, diagnostic factories, errors, logging, and common utilities.
  [RuntimeLib.luau](../include/RuntimeLib.luau) and [Promise.luau](../include/Promise.luau) provide shipped runtime
  support. Helpers requested through `state.TS(...)` must agree with this runtime.

Luau AST construction and rendering live in the separate `@roblox-ts/luau-ast` package. Filesystem translation and
Rojo resolution likewise come from `@roblox-ts/path-translator` and `@roblox-ts/rojo-resolver`. Fix issues at the
appropriate layer; verify a dependency release is available before relying on its new API.

## Prerequisites and Evaluation Order

Pass an explicit `Prereqs` collector to transforms that emit caller prerequisites. Create a separate `new Prereqs()`
for each statement destination, then attach its `.statements` to the appropriate branch, loop, or enclosing list.
`prereqs.push()` and `prereqs.pushList()` append to that collector. Pass the intended collector explicitly through
callbacks instead of closing over an outer one. Statement transforms return their complete statement lists,
with any prerequisite collectors kept local.

Assemble final output in plain Luau lists; append each collector after its collection phase is complete,
since `luau.list.pushList()` consumes the appended list. Thin forwarding helpers may return `.statements` directly.
Keep prerequisites in the correct branch, loop iteration, and source evaluation order.

When changing destinations, inspect [ensureTransformOrder.ts](../src/TSTransformer/util/ensureTransformOrder.ts),
[transformWritable.ts](../src/TSTransformer/nodes/transformWritable.ts), and
[transformCallExpression.ts](../src/TSTransformer/nodes/expressions/transformCallExpression.ts).
Calls also pass through [transformOptionalChain.ts](../src/TSTransformer/nodes/transformOptionalChain.ts).

## Macro Operands

Macros can reorder, repeat, or discard inputs and invoke callbacks. Removing a temporary needs evidence that reads,
writes, receiver rebinding, errors, conditional execution, and allocation identity remain correct. A simple identifier
can still be mutable. Inspect both used-result and statement-only forms.

For operand handling and temporary elimination, use [Macro evaluation](macro-evaluation.md), which describes the
operand contract, effect analysis, and relevant source-level tests.

## Value Counts, Truthiness, and Indexing

Multiple returns, `LuaTuple`, varargs, and zero-return calls are context-sensitive. Parentheses can intentionally force
one value or `nil`: `tonumber(foo())` can error if `foo` returns no values. Preserve the contracts in
[wrapReturnIfLuaTuple.ts](../src/TSTransformer/util/wrapReturnIfLuaTuple.ts) and `fixVoidArgumentsForRobloxFunctions`
in [transformCallExpression.ts](../src/TSTransformer/nodes/expressions/transformCallExpression.ts).

Use the function's original signature to decide how many values cross a call. A concrete `LuaTuple<[A, B]>`
returns two Luau values. An ordinary `[A, B]`, a nullable `LuaTuple<[A, B]> | undefined`, or a generic `T`
returns one value (a table or possibly `nil`). Instantiating `T` at the call site cannot change the compiled function.
An optional call can also produce `nil` without changing the signature of the function it calls.

[returnsLuaTuple.ts](../src/TSTransformer/util/returnsLuaTuple.ts) shares this decision across return statements,
indexing, destructuring, and callbacks. A compatible function reference keeps its identity. The generic
callbacks in `map`, `mapFiltered`, and `reduce` expect one result, just like a user-defined generic callback.
An inline arrow or object method can produce the result its target expects. Existing callbacks keep their
original convention, even inside arrays and objects. When conventions differ, write an explicit conversion.

```ts
type Pair = LuaTuple<[number, number]>;
declare function pair(): Pair;
declare function run<T>(read: () => T): T;

const rows = [1].map(() => pair()); // passing pair directly would return two values
const values = run(() => pair()); // collect multiple results into a table
const read: () => Pair = () => values; // return the table's elements as multiple results
```

Forward any required parameters in the arrow. If a factory creates the callback, store it once before writing
the arrow. Use a named conversion if callers need to share the same function reference. When exporting a stored
callback whose inferred declaration would promise multiple values, use `export const read = () => stored()`.

A Luau dependency must return what its declaration promises. Rebuild older producers that
return a table behind a multiple-return declaration, or declare the table as an ordinary tuple.

Luau treats `0` and `""` as truthy. Use the shared truthiness helpers for TypeScript conditions. TypeScript arrays need
index offsets; numeric keys on ordinary objects do not. Reuse the type and indexing helpers rather than applying
either rule by syntax alone.

## Strings

Use [createStringFromLiteral.ts](../src/TSTransformer/util/createStringFromLiteral.ts) for source literals, including
template parts and string-named imports/exports through the existing transform helpers. Preserve written escapes with
`node.getText()`; decoded `node.text` can lose spelling or change escape meaning. `luau.string()` receives escaped
content; it is not a general-purpose TypeScript string escaper. Avoid double escaping. Check the renderer contract
when changing delimiters or spacing.

## Modules and Projects

Import/export changes affect type-only elision, aliases, mutable exports, re-exports, package entry points, and Rojo
network/isolation rules. Trace [createImportExpression.ts](../src/TSTransformer/util/createImportExpression.ts),
the import/export transforms, [transformSourceFile.ts](../src/TSTransformer/nodes/transformSourceFile.ts), and
TransformState's module mappings together.

Project references use a shared deployment when the build root contains source files, explicitly selects
`rbxts.rojo` / `--rojo`, or is an unscoped solution with an automatically discovered Rojo file. The root supplies the
runtime folder. Referenced packages retain their own Rojo discovery for package-local imports; games and models
without an explicit Rojo config use the root's tree. References with an explicit Rojo file must have compatible mounts.
Empty intermediate configs group their references; mount checks apply to the consuming deployment, including projects
reached through those groups.

A solution root without a shared deployment builds its projects independently. A scoped package's editor-only
solution ignores its automatically discovered library Rojo file. Each concrete project uses its own `rbxts.type`,
Rojo file, and runtime folder. This supports an editor-only `tsconfig.json` grouping `tsconfig.lib.json` and
`tsconfig.spec.json`, with the library emitted as a package and the spec emitted as a test game.
Deployment options on the grouping root do not override those projects; other build options such as
`--luau` still apply across the solution. Select `--rojo` explicitly to give a solution one shared deployment.

Rojo source-path validation checks compilation inputs, including imported files, rather than treating everything
under a composite project's default `rootDir` as source. Output and runtime folders can be mounted inside that directory.
Deployment configs beside the tsconfig are excluded from asset copying so they cannot change the output's Rojo tree.
Direct `$path` references to nested project files participate in cache invalidation and watching, including optional
files that have not been created yet. Package imports prefer explicit virtual mounts before trying a symlink's real directory.

Libraries shared by independent games should use package output, with a Rojo layout that supports their imports.
Code compiled as a game contains paths specific to its deployment and cannot be mounted arbitrarily in another game.
Referencing game or model output also requires a shared runtime folder so imports use the same runtime instance.

When adding a compiler option, check [src/Shared/types.ts](../src/Shared/types.ts), `DEFAULT_PROJECT_OPTIONS` in
[src/Shared/constants.ts](../src/Shared/constants.ts), CLI flags, and VirtualProject together. Plugin changes also need
the reprint/rebind path in [compileFiles.ts](../src/Project/functions/compileFiles.ts): transformed TypeScript nodes
cannot be assumed to retain valid symbol or type information.

## Types and Diagnostics

Use symbol identity and existing union/intersection/constraint helpers. Keep TypeScript node/type/symbol caches
within their program or compilation lifetime. Preserve diagnostics and their locations when caching results.
`DiagnosticService` is shared mutable state and must be flushed at compilation boundaries.

## Optimizations and Upgrades

Prove eligibility before emitting optimized code and retain the fallback. For loops, test both `optimizedLoops`
settings: Luau numeric-for bounds are evaluated once, which can differ from a TypeScript condition.

Keep TypeScript and the `@types/ts-expose-internals` alias aligned. The alias intentionally targets the maintained
`@roblox-ts/ts-expose-internals` fork. Test newly accepted syntax as well as old cases, inspect emitted Luau, and
exercise parsing/runtime behavior; a green pre-existing suite can miss a new syntax path.

## Compiler Performance

Compare the same source and dependencies with clean, rebuilt compiler versions. Separate cold/warm and incremental
runs, repeat measurements, and distinguish compile time from generated-program runtime. Use a representative project
when available, inspect before/after emit, and profile before optimizing unrelated hot paths.

Do not claim a meaningful speedup from timing noise. Split unrelated optimizations into independently reviewable
PRs based on the repository's actual target branch.

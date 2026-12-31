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

Luau treats `0` and `""` as truthy. Use the shared truthiness helpers for TypeScript conditions. TypeScript arrays need
index offsets; numeric keys on ordinary objects do not. Reuse the type and indexing helpers rather than applying
either rule by syntax alone.

### LuaTuple return types

A function whose declared or inferred return type is `LuaTuple<Row>` returns multiple Luau values. A function
returning `Row` returns one table. Storing a call result captures the values in a table. Destructuring, spreading,
and forwarding a direct call can use the values directly, even if the TypeScript call is parenthesized.

```ts
type Row = [number, number];
type Pair = LuaTuple<Row>;

function pair(): Pair {
	return $tuple(7, 8);
}

function capture<T>(value: T) {
	return () => value;
}

const [a, b] = pair(); // two values
const read = capture<Row>(pair()); // read() returns one table
const rows = [1].map((): Row => pair()); // one table per item

function forward<T extends unknown[]>(read: () => LuaTuple<T>): LuaTuple<T> {
	return read();
}
```

A generic implementation must know its return convention before the caller picks a type. Calling
`capture(pair())` would give `T` the type `Pair`, promising two values from a closure that returns one table.
A stored `const value = pair()` still infers `Pair`. Write `const value: Row = pair()` to pass it as ordinary
generic data. Use the same ordinary tuple type for collection elements.

An async function returning `Promise<Pair>` resolves with two separate values. A `Promise<Row>` resolves with
one table. The compiler uses the resolved type to choose the same convention for `await` as for a direct call.

```ts
async function read(): Promise<Pair> {
	return $tuple(7, 8);
}

async function consume() {
	const [a, b] = await read(); // two values
	const saved = await read(); // one table
	return read(); // forward both values
}

read().then((a, b) => a + b);
Promise.resolve<Row>([7, 8]).then(([a, b]) => a + b);
```

The runtime forwards all resolved values. In a position where Luau expands a call, the compiler uses
parentheses to enforce a single result for an ordinary promise. For example, `math.max(1, await p)` emits
`math.max(1, (TS.await(p)))`. A function that falls through now resolves with zero values. When used as a
single argument, its awaited result still supplies one `nil`.

When converting a `Promise<Pair>` into a `Promise<Row>`, use `return await read()` inside a function declared
to return `Promise<Row>`. That captures the results in a table. A direct `return read()` would adopt the
original promise and pass both values through. Keep a promise out of the first slot of a multiple return
for the same reason. Use an ordinary tuple if you need to keep that promise as data.

For generic forwarding, return the original promise. A callback like `p.then(x => x)` drops all but the first
value. Use `(...args: Promise.Args<T>)` for a callback that handles a `Promise<T>`. If a value can be either a
stored pair or a promise of a pair, use `return await value` to handle both. Keep the compiler, runtime and
`@rbxts/compiler-types` in sync and rebuild packages that produce or consume these results.

For multiple returns, write `LuaTuple<T>` in the signature or constrain the type parameter to `LuaTuple`.
A constraint like `T extends number[]` still permits ordinary arrays.

When migrating code to 3.1, check these boundaries.

- Give callbacks and overloads the same return convention as their implementation. Use an explicit return type
  on the arrow as in `map` above. Passing `pair` to `map<Row>` leaves its implementation unchanged.
- Keep `Promise<Pair>` explicit at the await site. When an interface extends `Promise<Pair>`, TypeScript
  infers the first callback argument as the awaited value. Assign it to a `Promise<Pair>` variable before
  awaiting to receive both values. Keep that result type consistent when passing objects with promise fields.
- Use `Row | undefined` for an optional table or `LuaTuple<[] | Row>` for zero or two returns.
  `Pair | undefined` mixes two conventions in one return signature.
- A generic lookup such as `() => T[K]` can hide a change in return convention. For a known multiple-return
  callback, use a concrete signature like `() => Pair`, or `type Read<T> = () => T` and `Read<Pair>`.
- Rebuild packages that expose these signatures along with their consumers. Older Luau can disagree with its
  declarations. Assertions, structural assignments and inherited or mapped types can also hide a mismatch.
  The compiler checks direct signatures and generic substitutions. It limits repeated expansion of the same
  declaration, so deeply nested or recursive factories can hide a mismatch. Give exported callbacks explicit
  signatures and test them from a consumer.

Stored tuples use ordinary Luau tables. Once stored, trailing `nil` values can lose their count. Forward the call
directly if that count matters. See [validateLuaTuple.ts](../src/TSTransformer/util/validateLuaTuple.ts) for the
signature checks and [transformReturnStatement.ts](../src/TSTransformer/nodes/statements/transformReturnStatement.ts)
for how the callee uses its signature.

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

With `--noInclude`, keep the externally supplied runtime folder (`includePath`) outside every project's
`outDir` and `declarationDir`. The compiler can still copy its bundled runtime into an output directory.

Rojo source-path validation checks compilation inputs, including imported files, rather than treating everything
under a composite project's default `rootDir` as source. Output and runtime folders can be mounted inside that directory.
Deployment configs beside the tsconfig are excluded from asset copying so they cannot change the output's Rojo tree.
Direct `$path` references to nested project files participate in cache invalidation and watching, including optional
files that have not been created yet. Package imports prefer explicit virtual mounts before trying a symlink's real directory.

Project-reference builds treat `outDir` as compiler-owned. Keep nested Rojo projects in the source tree. A build
removes nested project files with no corresponding source, even if you edited the output or referenced it with
`$path`. Keep the deployment config selected by `--rojo` or auto-discovery outside every project's
`outDir` and `declarationDir` so a clean checkout can build without generated files.

Keep symlinks and junctions out of `outDir` and `declarationDir`. Rojo can otherwise resolve imports through
a link that cleanup removes. The output directory itself can be a junction to a dedicated output tree.
A source asset linked to a file is copied by value.

The compiler applies mount changes before compiling the owning project and its consumers. If resolution or
compilation of the owner fails, it restores the previous copies. If an older compiler left an invalid copy in
the output, repair its source and remove that generated copy once so the compiler can read the deployment.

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

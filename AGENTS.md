# Working in roblox-ts

roblox-ts compiles a supported subset of TypeScript into Luau for Roblox. **Correctness comes first. Our north star
is readable, idiomatic Luau that looks like a human wrote it.** Users debug the generated code, so keep it easy to
trace back to the TypeScript source.

## Working agreements

- Complete the requested scope through applicable implementation, validation, and final diff review. Fix failures
  introduced by the change. If blocked, finish independent work and report the specific blocker and unfinished validation.
- Make routine, reversible decisions without asking again. Ask when missing information materially changes the
  outcome or authorization and cannot be inferred from the request or existing context.
- Keep work local unless the user authorizes the relevant external action: pushing, opening a PR, posting a GitHub
  comment or review, merging a PR, or publishing a release. Local reviews, isolated checkouts, and temporary merges for
  validation are allowed within the requested task. Continue within authorization already given.
- Check the branch, worktree, and existing diff before editing. Preserve unrelated work. Use isolated worktrees
  when building, running, or modifying multiple revisions; read-only diffs do not require one. Preserve a checkpoint
  before a risky refactor or rebase.
- Keep changes focused. Extract shared logic where it has real callers. Avoid speculative abstractions, unrelated
  dependency upgrades, and incidental formatting changes.
- Prefer information TypeScript already resolved at the use site. For example, two imports can reach the same
  physical file through different symlinks, so the file alone cannot tell you which path the author imported.

## Finding the relevant code

The pipeline is TypeScript source → TypeScript AST/type checker → Luau AST → rendered Luau.
`src/CLI/` handles commands; `src/Project/` coordinates compilation; `src/TSTransformer/` lowers syntax and macros;
`src/Shared/` owns options, diagnostics, and shared utilities; `include/` contains runtime support.

Use the references that apply to the task:

- For setup or test execution, use [CONTRIBUTING.md](CONTRIBUTING.md#running-tests). For new regressions, use its
  [test guidance](CONTRIBUTING.md#writing-regression-tests).
- For unfamiliar compiler boundaries, use the [pipeline map](docs/compiler.md#pipeline-and-entry-points).
  For prerequisite placement, use [evaluation order](docs/compiler.md#prerequisites-and-evaluation-order).
- For macro operands or temporary elimination, use [macro evaluation](docs/macro-evaluation.md).
  For value counts, strings, imports, state, or upgrades, use the matching section of the [compiler guide](docs/compiler.md).
- For compile-time performance work, use the [benchmark guidance](docs/compiler.md#compiler-performance).

Read the relevant callers, helpers, and tests when changing behavior. Trace a compiler reproducer from TypeScript
through emitted Luau to runtime behavior. Prefer current implementation and configuration when older READMEs disagree.
Use `package.json` for scripts and versions, `foreman.toml` for tool pins, and `.github/workflows/` for CI behavior.

## Luau emit quality

- When changing or reviewing a transform, read the rendered Luau. Prefer direct expressions, native control flow,
  and multiple assignment where they fit. Check what each extra local, wrapper, or flag accomplishes.
- Preserve evaluation order, scope, control flow, and Luau value counts. Keep prerequisites in the right branch or
  loop iteration. A temporary may protect a mutable read and parentheses may force a single result. Preserve written
  string escapes through the existing literal helpers.
- Compare the smallest failing example with a nearby case that already works. Check runtime behavior and exact
  emit for both. In `<Box value={n}>{n++}</Box>`, the prop must see the old value of `n`. When the prop reads
  a constant instead, [the JSX order tests](tests/compiler/jsx/order.test.ts) show how to keep the props table inline.

## Validation

- Prefer source-level runtime regressions in `tests/src/`, diagnostics for invalid source, and exact-emit snapshots
  in `tests/compiler/` for output quality. Add runtime assertions and snapshots when both behavior and emit can regress.
- For behavior-preserving refactors, compile the same inputs on the base and revised compiler. Compare the emitted
  Luau and diagnostics. Keep fixes for existing bugs separately reviewable.
- When comparing compiler versions, isolate generated output and build-info caches per version. Test the normal
  in-place upgrade separately before adding a workaround for a problem seen when switching versions back and forth.
- For package compatibility, compare the published declarations and Luau with what a separately compiled consumer
  expects. Distinguish potential type mismatches from failures reproduced at runtime.
- For compiler or runtime behavior changes, build before focused validation, run focused regressions while iterating,
  then run `npm test` and `npm run eslint` on the final code. `npm test` includes the build, Jest, Rojo, and Lune stages.
- The full test suite launches Node subprocesses for CLI, watch, and project-reference checks. In restricted agent
  environments, arrange the required subprocess permissions before running it. Treat `spawnSync ... EPERM` as an
  environment signal first; rerun the affected validation with those permissions before diagnosing a compiler failure.
- A focused snapshot run does **not** refresh the complete runtime output. Before running Rojo and Lune separately,
  compile the runtime project with `tests/compiler/compile.test.ts` or the full Jest suite.
- For documentation-only changes, check formatting, referenced paths, and the diff. Compiler tests are unnecessary.
  Repeat or broaden completed checks only when subsequent changes, failures, or unresolved concerns require it.
- Meet the 100% patch coverage requirement configured in `codecov.yml`. Prefer source-level regressions and investigate
  uncovered branches without fabricating internal states or weakening the threshold. Check existing coverage before adding cases.

## Code and comment style

Follow `.prettierrc`, `.editorconfig`, and `eslint.config.ts` for formatting, imports, and lint rules. Preserve these
additional conventions in new or edited code:

- Always use braces for `if`, `else`, and loop bodies, including single-line early returns, `continue`, and `break`.
  Keep ordinary `else if` chains without an extra enclosing block.
- Separate logical stages with blank lines in functions and tests. Keep closely related statements together and
  comments adjacent to the code they explain.
- Comments start lowercase unless the first identifier is capitalized, and have no ending punctuation. Explain why,
  a non-obvious invariant, or an edge case. Preserve useful explanations and describe current behavior.
- Favor readable stages and well-named helpers. Measure a suspected performance cost before sacrificing maintainability.
  Use narrowing or optional chaining when absence is valid, and assertions for established invariants; do not add
  non-null assertions merely to suppress uncertainty.
- Keep generated output (`out/`, `tests/out/`, `tests/include/`, coverage, and `.rbxl` files) out of source changes.
  Edit TypeScript test sources, not their generated Luau. `CLAUDE.md` contains only `@AGENTS.md`.

## Reporting and PRs

Report the outcome, relevant validation, and remaining limitations plainly. Distinguish observed results from
assumptions; never report an unrun check as passing. For a bug finding, give a concrete trigger, consequence, and
precise code location.

When a PR is requested, keep its title and description brief and specific to the final change. Explain the problem,
resulting behavior, and relevant validation. Include a small before/after Luau example or concrete walkthrough when
useful. Update the description when scope changes. Identify unreleased dependency prerequisites and keep dependent
work draft until they are available.

# Testing & Modularity Enforcement

## Android Emulator QA Contract

Use the repository-owned mobile-admin commands for Android emulator QA:

```bash
pnpm --filter baci-mobile-admin android:emulator
pnpm --filter baci-mobile-admin android:install
pnpm --filter baci-mobile-admin android:metro
pnpm --filter baci-mobile-admin android:launch
```

## Mandatory Test Coverage

Every new or significantly modified file MUST have a colocated test file:

| Source File | Test File |
|-------------|-----------|
| `MyComponent.tsx` | `MyComponent.test.tsx` |
| `useMyHook.ts` | `useMyHook.test.ts` |
| `my-util.ts` | `my-util.test.ts` |
| `route.ts` (API) | `route.test.ts` |
| `my-schema.ts` (Zod) | `my-schema.test.ts` |

### What Requires Tests

- **New components** — render, interactions, loading/error states
- **New hooks** — state transitions, error handling, context integration
- **New utilities/helpers** — all input variations, edge cases
- **New API routes** — auth (401), validation (400), success (200), errors (500)
- **New Zod schemas** — valid parsing, each validation rule, boundary values
- **Bug fixes** — a regression test proving the fix works (see Regression Tests section below)

### What Does NOT Require Tests

- Pure type files (`types/*.ts`) with no runtime logic
- Configuration files (`config/*.ts`) that only export constants
- Re-export barrel files (`index.ts`)
- CSS/style-only changes
- Documentation-only changes

## Test Quality Standards

- **AAA pattern**: Arrange, Act, Assert — in that order, clearly separated
- **Descriptive names**: `it('returns 401 when user is not authenticated')` not `it('works')`
- **Both paths**: Every test suite covers success AND error/edge cases
- **No implementation details**: Test behavior, not internal state or method calls
- **No flaky tests**: No `setTimeout`, no random data, no network calls without mocks
- **Prefer role queries**: `screen.getByRole('button', { name: 'Submit' })` over `getByTestId`

## Regression Tests (Bug Fixes)

**MANDATORY**: Every bug fix MUST include a regression test. Regression tests differ from feature tests — they prove a specific bug cannot recur.

### Requirements

1. **Reproduce first** — Write a test that would FAIL against the buggy code, proving the bug exists.
2. **Pass after fix** — The same test PASSES once the fix is applied.
3. **Target the exact condition** — Test the specific input, state, or edge case that triggered the bug. Keep it minimal.
4. **Descriptive naming** — Include bug context in the test name:
   - `it('does not crash when product price is zero')`
   - `it('handles empty merchant_id without throwing')`
   - `it('sanitizes script tags in SVG receipt content')`

### Structure

```typescript
describe('bugfix: [brief description of what was broken]', () => {
  it('[correct behavior] when [condition that triggered the bug]', () => {
    // Arrange: Set up the exact conditions that triggered the bug
    const input = { price: 0, quantity: 1 }; // the edge case

    // Act: Perform the action that previously failed
    const result = calculateTotal(input);

    // Assert: Verify correct behavior (not the old broken behavior)
    expect(result).toBe(0);
  });
});
```

### Feature Tests vs Regression Tests

| | Feature Tests | Regression Tests |
|---|---|---|
| **When** | Writing new code or adding functionality | Fixing a bug |
| **Purpose** | Verify new behavior works as designed | Verify a specific bug does NOT recur |
| **Scope** | Broad — cover happy path, edge cases, error states | Narrow — test only the exact failing scenario |
| **Naming** | Describes expected behavior | Describes what was broken and is now fixed |
| **Required for** | New components, hooks, utils, API routes, schemas | Every bug fix, no matter how small |

### Anti-Patterns

```typescript
// BAD: Regression test that doesn't test the actual bug condition
it('works correctly', () => {
  expect(calculateTotal({ price: 10, quantity: 2 })).toBe(20); // normal case, not the bug
});

// GOOD: Regression test targeting the exact edge case
it('returns 0 when price is zero instead of NaN', () => {
  expect(calculateTotal({ price: 0, quantity: 5 })).toBe(0); // the actual bug condition
});
```

## Modularity Rules

These rules apply to ALL code written by ANY agent:

- **One export per file**: Each file has a single primary export (component, hook, utility, schema)
- **Max 300 lines**: If a file exceeds 300 lines, split it. Extract sub-components, helpers, or constants
- **No God components**: A component doing 3+ unrelated things must be split
- **Shared logic → packages/shared/**: If 2+ apps use the same logic, extract it
- **Schemas → schemas/ directory**: No inline Zod schemas in components or API routes
- **Constants → dedicated files**: No magic strings/numbers. Extract to `config/` or `constants/`
- **Hooks for side effects**: Complex `useEffect` logic should be extracted into custom hooks

## Pre-Completion Checklist

Before marking any task as complete, verify:

1. New source files have colocated test files
2. Tests pass for the affected packages: `base=$(sh ci_scripts/quality-gate-affected-base.sh); env ${base:+TURBO_SCM_BASE=$base} pnpm turbo test ${base:+--affected}` (CI's Quality Gate runs the tests for every PR)
3. No files exceed 300 lines
4. No duplicated logic across files (extract to shared)
5. All exports are typed (no implicit `any`)

## Local Runs vs CI

Many agents share one Mac, and CI's Quality Gate already runs lint, typecheck and tests for every PR, with its own affected and targeted selection. Locally:

- On macOS/Linux with Python 3, use `pnpm turbo run typecheck:local --filter=@baci/web --concurrency=2` (substitute the affected package). For multiple packages use the affected scope below. If it would select the full repository, prefer explicit filters for local feedback and leave comprehensive validation to CI.
- Turbo reuses successful results across worktrees. Concurrent identical tasks block on a shared file lock and receive the owner's exit status. Keep the default cache, wait for completion without polling, and never repeat a successful unchanged check or run raw root tsc as a follow-up. Independent worktrees can continue. Local checks resolve the package compiler, use two TS7 checkers and separate per-config incremental files for no-emit checks. Use the original scoped typecheck on systems without POSIX file locking.
- Run the tests your change touches: each new or changed test file, failing first and then passing.
- For broader checks, use the affected scope: `base=$(sh ci_scripts/quality-gate-affected-base.sh)`, then `env ${base:+TURBO_SCM_BASE=$base} pnpm turbo <lint|typecheck:local|test> ${base:+--affected}`. When the helper prints nothing (no `origin/main` merge base, `QUALITY_GATE_FULL=1`, a change outside the `apps/<name>/` and `packages/<name>/` workspaces such as a migration or a file directly under `apps/`, a change inside a nested workspace listed in `pnpm-workspace.yaml`, or a changed file whose old or new path another workspace names; Markdown outside those folders is exempt unless a file in them names it), this runs the full task, and the `env` prefix leaves `TURBO_SCM_BASE` unset instead of exporting an empty value. The helper checks literal paths only: imports between packages are covered by Turbo's own package graph, but a path built at run time goes undetected, and CI's Quality Gate still runs on every PR. Plain `--affected` compares against the local `main` branch, which is often stale and selects every package.
- Do not run full monorepo suites locally unless a task requires it, and never in a loop or in parallel with another full run.
- The Claude and Codex Stop hooks use this affected scope automatically. Set `QUALITY_GATE_FULL=1` to force the full gate.

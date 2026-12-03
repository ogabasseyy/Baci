import { expect, it } from 'vitest';
import { narrowJumiaPreflightAdmissionBudget } from './jumia-preflight-admission-budget';

it('an admission cap cannot extend the caller clock or detach its abort signal', () => {
  const caller = new AbortController();
  const candidate = new AbortController();
  const now = performance.now();
  const original = {
    deadline: now + 10_000,
    signal: caller.signal,
    isCurrent: () => true,
  };
  const cap = {
    deadline: now + 60_000,
    signal: candidate.signal,
    isCurrent: () => true,
  };
  const narrowed = narrowJumiaPreflightAdmissionBudget(original, () => cap);
  expect(narrowed?.deadline).toBe(original.deadline);
  expect(narrowed?.isCurrent()).toBe(true);
  caller.abort();
  expect(narrowed?.signal.aborted).toBe(true);
  expect(narrowed?.isCurrent()).toBe(false);
});

it('an accessor cannot admit after its scope guard, deadline, or signal is already closed', () => {
  const original = {
    deadline: performance.now() + 10_000,
    signal: new AbortController().signal,
    isCurrent: () => true,
  };
  expect(narrowJumiaPreflightAdmissionBudget(original, () => null)).toBeNull();
  expect(
    narrowJumiaPreflightAdmissionBudget(original, () => ({
      ...original,
      isCurrent: () => false,
    }))
  ).toBeNull();
  expect(
    narrowJumiaPreflightAdmissionBudget(original, () => ({
      ...original,
      deadline: -1,
    }))
  ).toBeNull();
  expect(
    narrowJumiaPreflightAdmissionBudget(original, () => ({
      ...original,
      signal: AbortSignal.abort(),
    }))
  ).toBeNull();
});

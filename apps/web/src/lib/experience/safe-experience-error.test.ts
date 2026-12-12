import { expect, it } from 'vitest';
import { CandidatePerformanceBudgetError } from './candidate-performance-budget';
import { CandidatePerformanceQualificationError } from './candidate-performance-qualification';
import { safeExperienceError } from './safe-experience-error';

it('returns only allowlisted diagnostics, even for a forged performance error', () => {
  const generic = { status: 'error', error: 'Experience request unavailable.' };
  expect(
    safeExperienceError(new CandidatePerformanceBudgetError('css', 4321, 1234))
  ).toEqual({
    ...generic,
    code: 'PERFORMANCE_BUDGET_EXCEEDED',
    resource: 'css',
  });
  expect(
    safeExperienceError(
      new CandidatePerformanceQualificationError('route-matrix-mismatch')
    )
  ).toEqual({
    ...generic,
    code: 'PERFORMANCE_NOT_QUALIFIED',
    reason: 'route-matrix-mismatch',
  });
  for (const message of [
    'PERFORMANCE_BUDGET_EXCEEDED',
    'PERFORMANCE_NOT_QUALIFIED',
    'private message',
  ]) {
    expect(safeExperienceError(Error(message))).toEqual({
      ...generic,
      code: 'UNAVAILABLE',
    });
  }
});

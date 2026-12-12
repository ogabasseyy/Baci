import { z } from 'zod';
import {
  experienceError,
  experienceErrorCode,
  experiencePerformanceBudgetError,
  experiencePerformanceQualificationError,
} from '@/schemas/experience-tool-results';
import { CandidatePerformanceBudgetError } from './candidate-performance-budget';
import { CandidatePerformanceQualificationError } from './candidate-performance-qualification';

export function safeExperienceError(e: unknown) {
  if (e instanceof z.ZodError) return experienceError('INVALID_REQUEST');
  if (
    e instanceof Error &&
    (e.message === 'BUILD_BUSY' || e.message === 'RUNNER_BUSY')
  )
    return experienceError('RATE_LIMITED');
  if (e instanceof CandidatePerformanceBudgetError)
    return experiencePerformanceBudgetError(e.resource);
  if (e instanceof CandidatePerformanceQualificationError)
    return experiencePerformanceQualificationError(e.reason);
  const code = experienceErrorCode.safeParse(
    e instanceof Error ? e.message : null
  );
  return experienceError(
    code.success &&
      code.data !== 'PERFORMANCE_BUDGET_EXCEEDED' &&
      code.data !== 'PERFORMANCE_NOT_QUALIFIED'
      ? code.data
      : 'UNAVAILABLE'
  );
}

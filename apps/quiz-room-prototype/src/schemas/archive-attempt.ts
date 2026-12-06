import { z } from 'zod';
import type { QuizAttemptStatus } from '../contracts';

export const archiveAttemptSchema = z
  .object({
    attemptId: z.string().min(1),
    customerId: z.string().min(1),
    userId: z.string().min(1),
    merchantId: z.string().min(1),
    leaderboardUsername: z.string(),
    status: z.enum([
      'started',
      'submitted',
      'scored',
      'disqualified',
      'expired',
      'test_reset',
      'tester_revoked',
      'event_cancelled',
    ] satisfies readonly QuizAttemptStatus[]),
    score: z.int().nonnegative(),
    elapsedMs: z.int().nonnegative(),
    submittedAtMs: z.int().nonnegative().max(8_640_000_000_000_000).nullable(),
    blocked: z.boolean(),
    deleted: z.boolean(),
    totalQuestions: z.int().positive(),
  })
  .refine((row) => row.score <= row.totalQuestions);

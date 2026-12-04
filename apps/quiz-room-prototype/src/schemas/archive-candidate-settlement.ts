import { z } from 'zod';

const attemptId = z.string().min(1).max(128);

export const archiveCandidateSettlementSchema = z.object({
  committed: z.boolean(),
  nextCursor: z.int().nonnegative().nullable(),
  excludedAttemptIds: z.array(attemptId).max(500),
  awardAttemptIds: z.array(attemptId).max(1),
});

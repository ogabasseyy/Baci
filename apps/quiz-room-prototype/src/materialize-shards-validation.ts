import { z } from 'zod';
import { type QuizPrivateResultRecord, QuizRoomError } from './contracts';
import type { PublishedShardEventMetadata } from './result-shard';

export interface MaterializeShardsPayload {
  eventMeta: PublishedShardEventMetadata;
  records: QuizPrivateResultRecord[];
  initializeEmptyShards?: boolean;
  skipEmptyAttemptShards?: boolean;
  publishMetadata?: boolean;
  nextOffset?: number;
  markComplete?: boolean;
}

const MAX_RECORDS_PER_REQUEST = 2_000;
const MAX_TOP100_ENTRIES = 100;

const nonEmptyString = z.string().refine((v) => v.trim().length > 0, {
  message: 'Must be a non-empty string',
});
const positiveFiniteNumber = z.number().finite().positive();
const nonNegativeFiniteNumber = z.number().finite().nonnegative();
const positiveInteger = z.number().int().positive();
const nonNegativeInteger = z.number().int().nonnegative();

const top100EntrySchema = z.object({
  attemptId: nonEmptyString,
  customerId: nonEmptyString,
  userId: nonEmptyString,
  leaderboardUsername: nonEmptyString,
  rank: positiveInteger,
  score: nonNegativeFiniteNumber,
  status: nonEmptyString,
  submittedAtMs: nonNegativeFiniteNumber.nullable(),
  totalTimeSeconds: nonNegativeFiniteNumber.nullable(),
});

const eventMetaSchema = z.object({
  publicationVersion: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  eventId: nonEmptyString,
  merchantId: nonEmptyString,
  mode: z.enum(['test', 'live']),
  eventStatus: z.enum(['completed', 'cancelled']),
  publishedAtMs: positiveFiniteNumber,
  endsAtMs: positiveFiniteNumber,
  participantCount: nonNegativeInteger,
  top100: z.array(top100EntrySchema).max(MAX_TOP100_ENTRIES),
  retentionExpiresAtMs: positiveFiniteNumber,
});

const privateResultRecordSchema = z.object({
  eventId: nonEmptyString,
  merchantId: nonEmptyString,
  attemptId: nonEmptyString,
  userId: nonEmptyString,
  customerId: nonEmptyString,
  leaderboardUsername: nonEmptyString,
  rank: positiveInteger,
  score: nonNegativeFiniteNumber,
  totalQuestions: positiveInteger,
  attemptStatus: z.enum(['submitted', 'scored']),
  submittedAtMs: nonNegativeFiniteNumber,
  totalTimeSeconds: nonNegativeFiniteNumber,
  hasAward: z.boolean(),
  retentionExpiresAtMs: positiveFiniteNumber,
});

export const materializeShardsPayloadSchema = z
  .object({
    eventMeta: eventMetaSchema,
    records: z.array(privateResultRecordSchema).max(MAX_RECORDS_PER_REQUEST),
    initializeEmptyShards: z.boolean().optional(),
    skipEmptyAttemptShards: z.boolean().optional(),
    publishMetadata: z.boolean().optional(),
    nextOffset: nonNegativeInteger.optional(),
    markComplete: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    for (let i = 0; i < data.records.length; i += 1) {
      const record = data.records[i];
      if (!record) continue;
      if (
        record.eventId !== data.eventMeta.eventId ||
        record.merchantId !== data.eventMeta.merchantId
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['records', i],
          message: 'Each record must include matching eventId and merchantId',
        });
      }
    }
  });

export function parseMaterializeShardsPayload(
  raw: unknown
): MaterializeShardsPayload {
  const parsed = materializeShardsPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const issuePath = firstIssue?.path.length
      ? `${firstIssue.path.join('.')}: `
      : '';
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      `${issuePath}${firstIssue?.message ?? 'Invalid materialize shards payload'}`,
      400
    );
  }
  return {
    eventMeta: parsed.data.eventMeta,
    records: parsed.data.records,
    initializeEmptyShards: parsed.data.initializeEmptyShards ?? true,
    ...(parsed.data.skipEmptyAttemptShards !== undefined
      ? { skipEmptyAttemptShards: parsed.data.skipEmptyAttemptShards }
      : {}),
    publishMetadata: parsed.data.publishMetadata ?? true,
    ...(parsed.data.nextOffset !== undefined
      ? { nextOffset: parsed.data.nextOffset }
      : {}),
    ...(parsed.data.markComplete !== undefined
      ? { markComplete: parsed.data.markComplete }
      : {}),
  };
}

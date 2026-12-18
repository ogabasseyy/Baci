import { z } from 'zod';
import {
  JUMIA_HISTORY_MAX_ROWS,
  JumiaHistoryLifecycleScopeSchema,
  JumiaHistoryProductSnapshotSchema,
} from './history-lifecycle';
import { jumiaPreflightCursorSchema } from './preflight-cursor';

export const JUMIA_HISTORY_MAX_PAGES = 20;
export const JUMIA_HISTORY_MAX_DECODED_BYTES = 1_048_576;

export const JumiaHistoryObservationProgressSchema = z.strictObject({
  version: z.literal(1),
  scope: JumiaHistoryLifecycleScopeSchema,
  knownCreatedProduct: z.boolean(),
  startedAt: z.int().positive(),
  cursor: jumiaPreflightCursorSchema,
  tokens: z
    .array(jumiaPreflightCursorSchema)
    .min(1)
    .max(JUMIA_HISTORY_MAX_PAGES - 1),
  bytes: z.int().positive().lt(JUMIA_HISTORY_MAX_DECODED_BYTES),
  products: z
    .array(JumiaHistoryProductSnapshotSchema)
    .max(JUMIA_HISTORY_MAX_ROWS),
});

export type JumiaHistoryObservationProgress = z.output<
  typeof JumiaHistoryObservationProgressSchema
>;

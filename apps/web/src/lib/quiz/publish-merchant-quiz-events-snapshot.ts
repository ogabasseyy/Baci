import { quizV2EventSchema } from '@baci/shared/schemas';
import { z } from 'zod';
import type { QuizSupabaseClient } from '@/app/api/merchant/quiz/generate/quiz-generate-helpers';
import { logger } from '@/lib/logger';
import { pushQuizEventsSnapshotToEdge } from './push-quiz-events-snapshot';
import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from './quiz-edge-config';

const merchantSnapshotSchema = z.object({
  merchantSlug: z.string().nullable(),
  hasActiveTestEvents: z.boolean(),
  events: z.array(z.unknown()).max(200),
});

export async function publishMerchantQuizEventsSnapshot(
  client: QuizSupabaseClient,
  merchantId: string,
  options: { fetchImpl?: typeof fetch; nowMs?: number; timeoutMs?: number } = {}
): Promise<{ pushed: boolean; reason?: string }> {
  if (!getQuizEdgeWorkerUrl() || !getQuizInternalCoordinatorSecret()) {
    return { pushed: false, reason: 'edge_worker_not_configured' };
  }
  const sourceUpdatedAtMs = options.nowMs ?? Date.now();
  const { data, error } = await client.rpc(
    'get_merchant_quiz_edge_schedule_v2',
    {
      p_merchant_id: merchantId,
    }
  );
  if (error) return { pushed: false, reason: 'snapshot_query_failed' };
  const result = merchantSnapshotSchema.safeParse(data);
  if (!result.success) return { pushed: false, reason: 'invalid_snapshot' };

  const { events, hasActiveTestEvents, merchantSlug } = result.data;
  const publicEvents = events.flatMap((event) => {
    const parsed = quizV2EventSchema.safeParse(event);
    return parsed.success && parsed.data.mode === 'live' ? [parsed.data] : [];
  });
  const rejectedRows = events.length - publicEvents.length;
  if (rejectedRows > 0) {
    logger.warn({
      event: 'quiz_edge_events_snapshot_rejected_rows',
      message: 'Quiz events omitted from the merchant edge snapshot',
      rejectedRows,
    });
  }

  return pushQuizEventsSnapshotToEdge(
    {
      merchantId,
      ...(merchantSlug?.trim() ? { merchantSlug } : {}),
      hasActiveTestEvents,
      sourceUpdatedAtMs,
      events: publicEvents,
    },
    options
  );
}

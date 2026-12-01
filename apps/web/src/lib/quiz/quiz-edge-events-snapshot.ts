import { logger } from '@/lib/logger';
import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from './quiz-edge-config';

export interface QuizEdgeEventsSnapshotInput {
  merchantId: string;
  merchantSlug?: string;
  events: readonly Record<string, unknown>[];
}

const SNAPSHOT_TIMEOUT_MS = 10_000;

/**
 * Pushes a merchant's sanitized public quiz events snapshot to Cloudflare
 * (`/api/quiz/admin/events-snapshot`) so `GET /api/quiz/events` can be served
 * at the edge without hitting Vercel Functions or Supabase during the
 * waiting-room `startsAt` spike.
 */
export async function pushQuizEventsSnapshotToEdge(
  input: QuizEdgeEventsSnapshotInput,
  options: { fetchImpl?: typeof fetch } = {}
): Promise<{ pushed: boolean; reason?: string }> {
  const workerUrl = getQuizEdgeWorkerUrl();
  const coordinatorSecret = getQuizInternalCoordinatorSecret();
  if (!workerUrl || !coordinatorSecret) {
    return { pushed: false, reason: 'edge_worker_not_configured' };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SNAPSHOT_TIMEOUT_MS);
  try {
    const response = await fetchImpl(
      `${workerUrl}/api/quiz/admin/events-snapshot`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${coordinatorSecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          merchantId: input.merchantId,
          ...(input.merchantSlug ? { merchantSlug: input.merchantSlug } : {}),
          events: input.events,
        }),
        signal: controller.signal,
      }
    );
    if (!response.ok) {
      logger.error({
        event: 'quiz_edge_events_snapshot_failed',
        merchantId: input.merchantId,
        message: 'Cloudflare events snapshot push returned non-OK',
        status: response.status,
      });
      return { pushed: false, reason: `http_${response.status}` };
    }
    return { pushed: true };
  } catch (error) {
    logger.error({
      error: error instanceof Error ? error.message : 'unknown',
      event: 'quiz_edge_events_snapshot_error',
      merchantId: input.merchantId,
      message: 'Cloudflare events snapshot push failed',
    });
    return { pushed: false, reason: 'network_error' };
  } finally {
    clearTimeout(timer);
  }
}

import { logger } from '@/lib/logger';
import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from './quiz-edge-config';

export interface QuizEdgeEventsSnapshotInput {
  merchantId: string;
  merchantSlug?: string;
  hasActiveTestEvents?: boolean;
  sourceUpdatedAtMs?: number;
  events: readonly Record<string, unknown>[];
}

const SNAPSHOT_TIMEOUT_MS = 10_000;

export async function pushQuizEventsSnapshotToEdge(
  input: QuizEdgeEventsSnapshotInput,
  options: {
    publicationSecret?: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    confirmSourceRevision?: true;
  } = {}
): Promise<{
  pushed: boolean;
  reason?: string;
  confirmedSourceRevision?: true;
}> {
  const workerUrl = getQuizEdgeWorkerUrl();
  const coordinatorSecret =
    options.publicationSecret ?? getQuizInternalCoordinatorSecret();
  if (!workerUrl || !coordinatorSecret) {
    return { pushed: false, reason: 'edge_worker_not_configured' };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const effectiveTimeout = Math.max(
    1,
    Math.min(SNAPSHOT_TIMEOUT_MS, options.timeoutMs ?? SNAPSHOT_TIMEOUT_MS)
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);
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
          ...(input.hasActiveTestEvents ? { hasActiveTestEvents: true } : {}),
          ...(input.sourceUpdatedAtMs !== undefined
            ? { sourceUpdatedAtMs: input.sourceUpdatedAtMs }
            : {}),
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
      if (response.status === 503) {
        const failure: unknown = await response.json().catch(() => null);
        if (
          failure &&
          typeof failure === 'object' &&
          'code' in failure &&
          failure.code === 'QUIZ_SNAPSHOT_MIRROR_FAILED'
        )
          return { pushed: false, reason: 'mirror_pending' };
      }
      return { pushed: false, reason: `http_${response.status}` };
    }
    if (options.confirmSourceRevision) {
      // The Worker may clamp the applied revision to its own clock.
      const receipt: unknown = await response.json().catch(() => null);
      if (
        receipt &&
        typeof receipt === 'object' &&
        'applied' in receipt &&
        receipt.applied === true &&
        'sourceUpdatedAtMs' in receipt &&
        typeof receipt.sourceUpdatedAtMs === 'number' &&
        Number.isSafeInteger(receipt.sourceUpdatedAtMs) &&
        receipt.sourceUpdatedAtMs > 0 &&
        receipt.sourceUpdatedAtMs <= (input.sourceUpdatedAtMs ?? 0)
      )
        return { pushed: true, confirmedSourceRevision: true };
      return { pushed: false, reason: 'revision_unconfirmed' };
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

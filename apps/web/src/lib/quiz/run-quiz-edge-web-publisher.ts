import { logger } from '@/lib/logger';
import type { QuizFinalizationClient } from './quiz-edge-auto-publish-queries';
import { readQuizEdgeWorkPriority } from './quiz-edge-work-priority';
import { hasQuizSweepWatermarksChanged } from './quiz-sweep-boundary-state';
import type { QuizSweepWatermarks } from './quiz-sweep-watermarks';

const WEB_ORIGIN = 'https://usebaci.com';
const PUBLISH_URL = `${WEB_ORIGIN}/api/quiz/finalize`;
const QUIET_INTERVAL_MS = 60_000;
// Acknowledged, retained-only results still need periodic privacy refreshes.
// Watermarks and the two-minute start window can wake this loop sooner.
const RETAINED_INTERVAL_MS = 60_000;
const FAILURE_RETRY_MS = 15_000;
const ACTIVE_INTERVAL_MS = 5_000;
const AUTH_RETRY_INTERVAL_MS = 60_000;
const MAX_SERVER_RETRY_DELAY_MS = 60_000;
const MIN_INTERVAL_MS = 2_000;
const PUBLISH_TIMEOUT_MS = 4_000;

let active = false;
let reportedConfigurationError = false;
let dirty = false;
let refreshOnNextPublish = false;
let lastAttemptAt = Number.NEGATIVE_INFINITY;
let nextCheckAt = Number.NEGATIVE_INFINITY;
let retryNotBefore = Number.NEGATIVE_INFINITY;
let lastObservedWatermarks: QuizSweepWatermarks | null = null;

export function resetQuizEdgeWebPublisher() {
  active = false;
  reportedConfigurationError = false;
  dirty = false;
  refreshOnNextPublish = false;
  lastAttemptAt = Number.NEGATIVE_INFINITY;
  nextCheckAt = Number.NEGATIVE_INFINITY;
  retryNotBefore = Number.NEGATIVE_INFINITY;
  lastObservedWatermarks = null;
}

/** The VPS uses its existing cron credential. The coordinator key stays on Web. */
export async function runQuizEdgeWebPublisher(
  client: QuizFinalizationClient,
  force: boolean,
  watermarks?: QuizSweepWatermarks,
  reportPending = false
) {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret || (appUrl !== WEB_ORIGIN && appUrl !== `${WEB_ORIGIN}/`)) {
    if (!reportedConfigurationError) {
      logger.warn({
        event: 'quiz_edge_web_publish_misconfigured',
        message:
          'Quiz Edge publication requires canonical Web origin and a cron credential',
      });
      reportedConfigurationError = true;
    }
    return;
  }
  reportedConfigurationError = false;

  let observedChange = false;
  if (watermarks && !watermarks.hasProbeFailure) {
    // Product-cache recovery can intentionally retain an older baseline. The
    // publisher observes each change once independently of that recovery.
    observedChange =
      lastObservedWatermarks !== null &&
      hasQuizSweepWatermarksChanged(lastObservedWatermarks, watermarks);
    lastObservedWatermarks = watermarks;
  }

  dirty ||= force || observedChange;
  refreshOnNextPublish ||= force || observedChange;
  const now = performance.now();
  if (
    active ||
    now < retryNotBefore ||
    now - lastAttemptAt < MIN_INTERVAL_MS ||
    (!dirty && now < nextCheckAt)
  )
    return;

  active = true;
  const requestRefresh = refreshOnNextPublish;
  dirty = false;
  refreshOnNextPublish = false;
  let interval = RETAINED_INTERVAL_MS;
  let attempted = false;
  let acknowledged = false;
  let startWindowDeadline = Number.POSITIVE_INFINITY;
  try {
    const probeStartedAtMs = Date.now();
    const probeStartedAt = performance.now();
    const { kind, startWindowAtMs } = await readQuizEdgeWorkPriority(
      client,
      probeStartedAtMs
    );
    if (startWindowAtMs !== undefined) {
      startWindowDeadline = probeStartedAt + startWindowAtMs - probeStartedAtMs;
    }
    if (kind === 'idle' || kind === 'quiet') {
      interval = QUIET_INTERVAL_MS;
    } else if (kind === 'active') {
      interval = ACTIVE_INTERVAL_MS;
    }
    if (kind === 'idle') return;
    attempted = true;
    lastAttemptAt = performance.now();
    const result = await fetch(PUBLISH_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cronSecret}`,
        ...(requestRefresh && { 'x-quiz-refresh-snapshot': '1' }),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS),
    });
    if (result.status === 401) {
      retryNotBefore = performance.now() + AUTH_RETRY_INTERVAL_MS;
      logger.warn({
        event: 'quiz_edge_web_publish_unauthorized',
        message: 'Quiz Edge web publisher rejected the VPS cron credential',
      });
      return;
    }
    if (!result.ok) {
      const retrySeconds = Number(result.headers.get('Retry-After'));
      if (Number.isSafeInteger(retrySeconds) && retrySeconds > 0) {
        retryNotBefore =
          performance.now() +
          Math.min(retrySeconds * 1_000, MAX_SERVER_RETRY_DELAY_MS);
      }
      logger.warn({
        event: 'quiz_edge_web_publish_failed',
        message: 'Quiz Edge web publisher returned a non-success status',
        status: result.status,
      });
      return;
    }
    const body: unknown = await result.json();
    if (
      body &&
      typeof body === 'object' &&
      'pending' in body &&
      typeof body.pending === 'boolean'
    ) {
      acknowledged = true;
      if (body.pending) {
        interval = ACTIVE_INTERVAL_MS;
        if (reportPending) {
          logger.info({
            event: 'quiz_edge_web_publish_pending',
            message: 'Quiz Edge work remains for the next scheduled VPS retry',
          });
        }
      }
    }
  } catch {
    logger.warn({
      event: 'quiz_edge_web_publish_failed',
      message: 'Quiz Edge web publisher request failed',
    });
  } finally {
    if (attempted && !acknowledged) {
      refreshOnNextPublish ||= requestRefresh;
      interval = Math.min(interval, FAILURE_RETRY_MS);
    }
    nextCheckAt = Math.min(performance.now() + interval, startWindowDeadline);
    active = false;
  }
}

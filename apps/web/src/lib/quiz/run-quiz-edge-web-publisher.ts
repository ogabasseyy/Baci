import { logger } from '@/lib/logger';
import type { QuizFinalizationClient } from './quiz-edge-auto-publish-queries';
import { readQuizEdgeWorkPriority } from './quiz-edge-work-priority';
import { hasQuizSweepWatermarksChanged } from './quiz-sweep-boundary-state';
import type { QuizSweepWatermarks } from './quiz-sweep-watermarks';

const WEB_ORIGIN = 'https://usebaci.com';
const PUBLISH_URL = `${WEB_ORIGIN}/api/quiz/finalize`;
const RETAINED_INTERVAL_MS = 15_000;
const RECENT_INTERVAL_MS = 5_000;
const MIN_INTERVAL_MS = 2_000;
const PUBLISH_TIMEOUT_MS = 4_000;

let active = false;
let dirty = false;
let refreshOnNextPublish = false;
let lastAttemptAt = Number.NEGATIVE_INFINITY;
let nextCheckAt = Number.NEGATIVE_INFINITY;
let lastObservedWatermarks: QuizSweepWatermarks | null = null;

export function resetQuizEdgeWebPublisher() {
  active = false;
  dirty = false;
  refreshOnNextPublish = false;
  lastAttemptAt = Number.NEGATIVE_INFINITY;
  nextCheckAt = Number.NEGATIVE_INFINITY;
  lastObservedWatermarks = null;
}

/** The VPS uses its existing cron credential. The coordinator key stays on Web. */
export async function runQuizEdgeWebPublisher(
  client: QuizFinalizationClient,
  force: boolean,
  watermarks?: QuizSweepWatermarks
) {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret || (appUrl !== WEB_ORIGIN && appUrl !== `${WEB_ORIGIN}/`))
    return;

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
  try {
    const priority = await readQuizEdgeWorkPriority(client, Date.now());
    if (priority === 'idle') return;
    interval =
      priority === 'recent' ? RECENT_INTERVAL_MS : RETAINED_INTERVAL_MS;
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
    if (!result.ok) {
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
      if (body.pending) interval = RECENT_INTERVAL_MS;
    }
  } catch {
    logger.warn({
      event: 'quiz_edge_web_publish_failed',
      message: 'Quiz Edge web publisher request failed',
    });
  } finally {
    if (attempted && !acknowledged) refreshOnNextPublish ||= requestRefresh;
    nextCheckAt = performance.now() + interval;
    active = false;
  }
}

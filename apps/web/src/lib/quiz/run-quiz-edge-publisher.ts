import { logger } from '@/lib/logger';
import type { QuizFinalizationClient } from './quiz-edge-auto-publish-queries';
import { runBestEffortQuizEdgeSync } from './quiz-edge-sweep-runner';
import { readQuizEdgeWorkPriority } from './quiz-edge-work-priority';
import { hasQuizSweepWatermarksChanged } from './quiz-sweep-boundary-state';
import type { QuizSweepWatermarks } from './quiz-sweep-watermarks';
import {
  getQuizVpsPublicationSecret,
  QUIZ_PUBLICATION_ORIGIN,
} from './quiz-vps-publication-config';

const QUIET_INTERVAL_MS = 60_000;
// Deletions and suppressions can change without an event watermark.
const RETAINED_INTERVAL_MS = 15_000;
const FAILURE_RETRY_MS = 15_000;
const ACTIVE_INTERVAL_MS = 5_000;
const AUTH_RETRY_INTERVAL_MS = 60_000;
const MIN_INTERVAL_MS = 2_000;
const SWEEP_BUDGET_MS = 6_000;

let active = false;
let idleConfirmed = false;

// Never let a pending or failed publication lose its next retry tick.
// Only a successful probe that found no schedule or retained work can park.
export function isQuizEdgePublisherIdle() {
  return idleConfirmed && !active && !dirty && !reportedConfigurationError;
}

let reportedConfigurationError = false;
let dirty = false;
let refreshOnNextPublish = false;
let lastAttemptAt = Number.NEGATIVE_INFINITY;
let nextCheckAt = Number.NEGATIVE_INFINITY;
let retryNotBefore = Number.NEGATIVE_INFINITY;
let lastObservedWatermarks: QuizSweepWatermarks | null = null;

export function resetQuizEdgePublisher() {
  idleConfirmed = false;
  active = false;
  reportedConfigurationError = false;
  dirty = false;
  refreshOnNextPublish = false;
  lastAttemptAt = Number.NEGATIVE_INFINITY;
  nextCheckAt = Number.NEGATIVE_INFINITY;
  retryNotBefore = Number.NEGATIVE_INFINITY;
  lastObservedWatermarks = null;
}

// No Web fallback. Never follow redirects with a publication payload. Both
// concurrent sweeps share the longest retry floor returned by Cloudflare.
const publishToWorker: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (
    url.origin !== QUIZ_PUBLICATION_ORIGIN ||
    !url.pathname.startsWith('/api/quiz/admin/')
  ) {
    throw new Error('Invalid Quiz Edge publication destination');
  }
  const response = await fetch(input, { ...init, redirect: 'error' });
  if (response.status === 401 || response.status === 403) {
    if (performance.now() >= retryNotBefore) {
      logger.warn({
        event: 'quiz_edge_publish_unauthorized',
        message: 'Quiz Worker rejected the VPS publication key',
      });
    }
    retryNotBefore = Math.max(
      retryNotBefore,
      performance.now() + AUTH_RETRY_INTERVAL_MS
    );
  } else if (!response.ok) {
    const seconds = Number(response.headers.get('Retry-After'));
    if (Number.isSafeInteger(seconds) && seconds > 0) {
      retryNotBefore = Math.max(
        retryNotBefore,
        performance.now() + Math.min(60, seconds) * 1000
      );
    }
  }
  return response;
};

export async function runQuizEdgePublisher(
  client: QuizFinalizationClient,
  force: boolean,
  watermarks?: QuizSweepWatermarks,
  reportPending = false
) {
  const publicationSecret = getQuizVpsPublicationSecret(process.env);
  if (!publicationSecret) {
    if (!reportedConfigurationError) {
      logger.warn({
        event: 'quiz_edge_publish_misconfigured',
        message:
          'Quiz Edge publication requires the direct Worker and a dedicated key',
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

  idleConfirmed = false;
  active = true;
  const requestRefresh = refreshOnNextPublish;
  dirty = false;
  refreshOnNextPublish = false;
  let interval = RETAINED_INTERVAL_MS;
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
    if (kind === 'idle') {
      idleConfirmed = true;
      return;
    }
    lastAttemptAt = performance.now();
    const { pending } = await runBestEffortQuizEdgeSync(
      client,
      SWEEP_BUDGET_MS,
      {
        fetchImpl: publishToWorker,
        publicationSecret,
        reuseSnapshots: true,
        force: requestRefresh,
      }
    );
    if (pending) {
      interval = ACTIVE_INTERVAL_MS;
      if (reportPending)
        logger.info({
          event: 'quiz_edge_publish_pending',
          message: 'Quiz Edge work remains for the next VPS sweep',
        });
    }
  } catch {
    refreshOnNextPublish ||= requestRefresh;
    interval = FAILURE_RETRY_MS;
    logger.warn({
      event: 'quiz_edge_publish_failed',
      message: 'Direct Quiz Edge publication failed',
    });
  } finally {
    nextCheckAt = Math.min(performance.now() + interval, startWindowDeadline);
    active = false;
  }
}

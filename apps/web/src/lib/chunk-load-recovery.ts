import {
  type ChunkFailureDetails,
  detectChunkFailureFromResourceTarget,
  detectChunkFailureFromValue,
} from '@/lib/chunk-load-recovery/chunk-failure-detection';
import { getPageDeploymentId } from '@/lib/chunk-load-recovery/page-deployment-id';
import {
  claimDeclinedTelemetryInSession,
  evaluateRecoveryGuard,
  type RecoveryGuardDecision,
  type RecoveryGuardStorage,
} from '@/lib/chunk-load-recovery/recovery-guard';
import {
  type ChunkRecoveryTriggerSource,
  sendChunkRecoveryTelemetry,
} from '@/lib/chunk-load-recovery/recovery-telemetry';

// A scheduled reload navigates within moments; if the page is somehow still
// alive after this window, chunk errors become visible again so a reload
// that never lands can never silently swallow failures (the reason the
// original unconditional suppression was removed in PR #2857).
const RELOAD_SUPPRESSION_WINDOW_MS = 10_000;
// Short grace period for capture-phase <script>/<link> resource errors so
// browser-aborted asset fetches during normal navigation or gateway redirects
// are cancelled by `beforeunload`/`pagehide` before triggering a reload.
const RESOURCE_ERROR_DEFER_MS = 150;

let chunkLoadRecoveryInitialized = false;
let browserRuntime: ChunkLoadRecoveryRuntime | undefined;
let reloadScheduledAtMs: number | null = null;
let declinedTelemetryRuntimes = new WeakSet<ChunkLoadRecoveryRuntime>();

export interface ChunkLoadRecoveryRuntime {
  getDeploymentId: () => string;
  getPathname: () => string;
  getSessionStorage: () => RecoveryGuardStorage | undefined;
  reload: () => void;
  getHost?: () => string;
  getNow?: () => number;
  getWindowName?: () => string;
  setWindowName?: (value: string) => void;
  isOffline?: () => boolean;
  resourceErrorDeferMs?: number;
  sendTelemetry?: typeof sendChunkRecoveryTelemetry;
}

function getRuntimeNow(runtime?: ChunkLoadRecoveryRuntime): number {
  return runtime?.getNow?.() ?? Date.now();
}

/**
 * True while a recovery reload scheduled on this page load should still be
 * navigating. Chunk errors observed in this window are noise from a page
 * that is already on its way out; errors after the window (or when no reload
 * was scheduled) stay fully visible.
 */
export function isChunkRecoveryReloadPending(nowMs = Date.now()): boolean {
  return (
    reloadScheduledAtMs !== null &&
    nowMs - reloadScheduledAtMs < RELOAD_SUPPRESSION_WINDOW_MS
  );
}

export function resetChunkLoadRecoveryStateForTests(): void {
  reloadScheduledAtMs = null;
  browserRuntime = undefined;
  chunkLoadRecoveryInitialized = false;
  declinedTelemetryRuntimes = new WeakSet<ChunkLoadRecoveryRuntime>();
}

function resolveGuardDecision(
  runtime: ChunkLoadRecoveryRuntime,
  commit: boolean
): RecoveryGuardDecision | 'skipped-offline' {
  if (runtime.isOffline?.()) {
    // Reloading a fully offline tab replaces the app with the browser's
    // network-error page; the error boundary UI is strictly better.
    return 'skipped-offline';
  }

  return evaluateRecoveryGuard(
    runtime,
    runtime.getDeploymentId(),
    runtime.getPathname(),
    commit
  );
}

function runRecovery(
  runtime: ChunkLoadRecoveryRuntime,
  details: ChunkFailureDetails,
  triggerSource: ChunkRecoveryTriggerSource
): boolean {
  const nowMs = getRuntimeNow(runtime);
  if (isChunkRecoveryReloadPending(nowMs)) {
    return false;
  }

  const deploymentId = runtime.getDeploymentId();
  const pathname = runtime.getPathname();
  const decision = resolveGuardDecision(runtime, true);

  let shouldSendTelemetry = decision === 'reload';
  if (decision !== 'reload') {
    const claimedInSession = claimDeclinedTelemetryInSession(
      runtime,
      deploymentId,
      pathname,
      decision
    );
    if (claimedInSession !== null) {
      shouldSendTelemetry = claimedInSession;
    } else if (!declinedTelemetryRuntimes.has(runtime)) {
      declinedTelemetryRuntimes.add(runtime);
      shouldSendTelemetry = true;
    }
  }

  if (shouldSendTelemetry) {
    try {
      runtime.sendTelemetry?.({
        action: decision === 'reload' ? 'reload' : decision,
        failedAssetDeploymentId: details.failedAssetDeploymentId,
        failedAssetUrl: details.failedAssetUrl,
        pageDeploymentId: deploymentId,
        pathname,
        triggerSource,
      });
    } catch {
      // Telemetry is best-effort; it must never block the recovery reload.
    }
  }

  if (decision !== 'reload') {
    return false;
  }

  reloadScheduledAtMs = nowMs;
  runtime.reload();
  return true;
}

export function createChunkLoadRecoveryHandlers(
  runtime: ChunkLoadRecoveryRuntime
) {
  let isPageUnloading = false;
  let pendingResourceErrorTimer: ReturnType<typeof setTimeout> | null = null;

  const cancelPendingResourceError = (): void => {
    if (pendingResourceErrorTimer !== null) {
      clearTimeout(pendingResourceErrorTimer);
      pendingResourceErrorTimer = null;
    }
  };

  return {
    handlePageUnload(): void {
      isPageUnloading = true;
      cancelPendingResourceError();
    },

    handleWindowError(
      event: Pick<ErrorEvent, 'error' | 'message'> & { target?: unknown }
    ): void {
      const details =
        detectChunkFailureFromValue(event.error) ??
        detectChunkFailureFromValue(event.message);

      if (details) {
        runRecovery(runtime, details, 'window-error');
        return;
      }

      // Resource load failures dispatch plain events with no error/message;
      // the failing <script>/<link> element is the only available signal.
      const resourceDetails = detectChunkFailureFromResourceTarget(
        event.target
      );
      if (!resourceDetails || isPageUnloading) {
        return;
      }

      const deferMs = runtime.resourceErrorDeferMs ?? 0;
      if (deferMs <= 0) {
        runRecovery(runtime, resourceDetails, 'resource-error');
        return;
      }

      if (
        pendingResourceErrorTimer !== null ||
        isChunkRecoveryReloadPending(getRuntimeNow(runtime))
      ) {
        return;
      }

      pendingResourceErrorTimer = setTimeout(() => {
        pendingResourceErrorTimer = null;
        if (isPageUnloading) {
          return;
        }
        runRecovery(runtime, resourceDetails, 'resource-error');
      }, deferMs);
    },

    handleUnhandledRejection(
      event: Pick<PromiseRejectionEvent, 'reason'>
    ): void {
      const details = detectChunkFailureFromValue(event.reason);
      if (details) {
        runRecovery(runtime, details, 'unhandled-rejection');
      }
    },
  };
}

function getBrowserRuntime(): ChunkLoadRecoveryRuntime | undefined {
  if (typeof window === 'undefined') {
    return undefined;
  }

  if (!browserRuntime) {
    const initialDeploymentId = getPageDeploymentId();
    browserRuntime = {
      getDeploymentId: () => initialDeploymentId,
      getHost: () => window.location.host,
      getPathname: () => window.location.pathname,
      getSessionStorage: () => window.sessionStorage,
      getWindowName: () => window.name,
      isOffline: () => window.navigator.onLine === false,
      reload: () => window.location.reload(),
      resourceErrorDeferMs: RESOURCE_ERROR_DEFER_MS,
      sendTelemetry: sendChunkRecoveryTelemetry,
      setWindowName: (value) => {
        window.name = value;
      },
    };
  }

  return browserRuntime;
}

/**
 * Entry point for React error boundaries. In production, render errors caught
 * by route `error.tsx` boundaries never dispatch `window` error events, so
 * chunk failures during client navigation are invisible to the listeners
 * below — boundaries must hand the caught error to recovery themselves.
 * Returns true when a recovery reload has been scheduled.
 */
export function attemptChunkLoadRecoveryFromBoundary(error: unknown): boolean {
  const runtime = getBrowserRuntime();
  if (!runtime) {
    return false;
  }

  const details = detectChunkFailureFromValue(error);
  if (!details) {
    return false;
  }

  return runRecovery(runtime, details, 'error-boundary');
}

/**
 * Pure check for render time: would recovery reload for this error right now?
 * Does not consume the once-per-deployment/path guard, so boundaries can pick
 * their UI before committing the reload in an effect.
 */
export function isChunkLoadRecoveryPending(error: unknown): boolean {
  const runtime = getBrowserRuntime();
  if (!runtime || !detectChunkFailureFromValue(error)) {
    return false;
  }

  return resolveGuardDecision(runtime, false) === 'reload';
}

export function initializeChunkLoadRecovery(): void {
  if (typeof window === 'undefined' || chunkLoadRecoveryInitialized) {
    return;
  }

  chunkLoadRecoveryInitialized = true;
  const runtime = getBrowserRuntime();
  if (!runtime) {
    return;
  }

  const handlers = createChunkLoadRecoveryHandlers(runtime);

  window.addEventListener('error', handlers.handleWindowError, {
    capture: true,
  });
  window.addEventListener(
    'unhandledrejection',
    handlers.handleUnhandledRejection,
    { capture: true }
  );
  window.addEventListener('pagehide', handlers.handlePageUnload);
  window.addEventListener('beforeunload', handlers.handlePageUnload);
}

import {
  CreditDirectScriptLoadError,
  getNavigatorOnlineStatus,
  isCreditDirectLoaded,
  type LoadCreditDirectScriptOptions,
  loadSingleScriptAttempt,
} from './credit-direct-script-dom';

export {
  CREDIT_DIRECT_SCRIPT_URL,
  type CreditDirectScriptLoadDiagnostics,
  CreditDirectScriptLoadError,
  isCreditDirectLoaded,
  type LoadCreditDirectScriptOptions,
} from './credit-direct-script-dom';

const MAX_SCRIPT_LOAD_ATTEMPTS = 3;
const MAX_PRELOAD_ATTEMPTS = 1;
const RETRY_DELAYS_MS = [800, 1800] as const;

let inFlightPreloadPromise: Promise<void> | null = null;
let cancelActivePreload: (() => void) | null = null;
let inFlightLaunchPromise: Promise<void> | null = null;
let cancelActiveLaunch: (() => void) | null = null;
let preloadFailedBeforeLaunch = false;

export function resetCreditDirectScriptLoaderForTests(): void {
  cancelActivePreload?.();
  cancelActiveLaunch?.();
  inFlightPreloadPromise = null;
  cancelActivePreload = null;
  inFlightLaunchPromise = null;
  cancelActiveLaunch = null;
  preloadFailedBeforeLaunch = false;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function loadScriptWithRetries({
  maxAttempts,
  startedAt,
  preloadFailed,
  attachExistingOnFirstAttempt,
  onRegisterCancel,
}: {
  maxAttempts: number;
  startedAt: number;
  preloadFailed: boolean;
  attachExistingOnFirstAttempt: boolean;
  onRegisterCancel?: (cancel: () => void) => void;
}): Promise<void> {
  let lastError: unknown;
  let attemptCount = 0;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (isCreditDirectLoaded()) {
      return;
    }

    attemptCount += 1;
    try {
      await loadSingleScriptAttempt(
        attempt === 0 && attachExistingOnFirstAttempt,
        attempt,
        onRegisterCancel
      );
      return;
    } catch (error) {
      lastError = error;
      const retryDelay = RETRY_DELAYS_MS[attempt];
      if (retryDelay !== undefined && attempt + 1 < maxAttempts) {
        await delay(retryDelay);
      }
    }
  }

  if (isCreditDirectLoaded()) {
    return;
  }

  const message =
    lastError instanceof Error
      ? lastError.message
      : 'Failed to load Credit Direct script';
  throw new CreditDirectScriptLoadError(message, {
    attemptCount,
    elapsedMs: Math.max(0, Date.now() - startedAt),
    isOnline: getNavigatorOnlineStatus(),
    ...(preloadFailed ? { preloadFailed: true } : {}),
  });
}

/**
 * Load the Credit Direct checkout script with bounded retries, preload
 * failure isolation, and DOM cleanup on transient network failures.
 */
export function loadCreditDirectScript(
  options?: LoadCreditDirectScriptOptions
): Promise<void> {
  if (isCreditDirectLoaded()) {
    preloadFailedBeforeLaunch = false;
    return Promise.resolve();
  }

  if (typeof document === 'undefined' || !document.head) {
    return Promise.reject(
      new CreditDirectScriptLoadError('Failed to load Credit Direct script', {
        attemptCount: 0,
        elapsedMs: 0,
        isOnline: getNavigatorOnlineStatus(),
      })
    );
  }

  if (options?.preload) {
    if (inFlightLaunchPromise) {
      return inFlightLaunchPromise;
    }
    if (inFlightPreloadPromise) {
      return inFlightPreloadPromise;
    }

    preloadFailedBeforeLaunch = false;
    const startedAt = Date.now();
    inFlightPreloadPromise = loadScriptWithRetries({
      maxAttempts: MAX_PRELOAD_ATTEMPTS,
      startedAt,
      preloadFailed: false,
      attachExistingOnFirstAttempt: true,
      onRegisterCancel: (cancel) => {
        cancelActivePreload = cancel;
      },
    })
      .then(() => {
        preloadFailedBeforeLaunch = false;
      })
      .catch((error) => {
        preloadFailedBeforeLaunch = true;
        throw error;
      })
      .finally(() => {
        inFlightPreloadPromise = null;
        cancelActivePreload = null;
      });

    return inFlightPreloadPromise;
  }

  if (inFlightLaunchPromise) {
    return inFlightLaunchPromise;
  }

  const startedAt = Date.now();
  const runLaunch = async () => {
    let preloadFailed = preloadFailedBeforeLaunch;

    if (options?.freshOnLaunch) {
      cancelActivePreload?.();
    } else if (inFlightPreloadPromise) {
      try {
        await inFlightPreloadPromise;
        if (isCreditDirectLoaded()) {
          preloadFailedBeforeLaunch = false;
          return;
        }
      } catch {
        preloadFailed = true;
      }
    }

    try {
      await loadScriptWithRetries({
        maxAttempts: MAX_SCRIPT_LOAD_ATTEMPTS,
        startedAt,
        preloadFailed,
        attachExistingOnFirstAttempt: !preloadFailed && !options?.freshOnLaunch,
        onRegisterCancel: (cancel) => {
          cancelActiveLaunch = cancel;
        },
      });
      preloadFailedBeforeLaunch = false;
    } catch (error) {
      preloadFailedBeforeLaunch = false;
      throw error;
    }
  };

  inFlightLaunchPromise = runLaunch().finally(() => {
    inFlightLaunchPromise = null;
    cancelActiveLaunch = null;
  });

  return inFlightLaunchPromise;
}

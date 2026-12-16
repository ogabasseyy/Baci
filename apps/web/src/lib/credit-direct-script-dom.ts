export const CREDIT_DIRECT_SCRIPT_URL =
  'https://checkout.creditdirect.ng/bnpl/checkout.min.js';

export const SCRIPT_LOAD_ATTEMPT_TIMEOUTS_MS = [
  10_000, 15_000, 20_000,
] as const;
const CREDIT_DIRECT_SCRIPT_SELECTOR = `script[src^="${CREDIT_DIRECT_SCRIPT_URL}"]`;

export interface LoadCreditDirectScriptOptions {
  preload?: boolean;
  freshOnLaunch?: boolean;
}

export interface CreditDirectScriptLoadDiagnostics {
  attemptCount: number;
  elapsedMs: number;
  isOnline?: boolean;
  preloadFailed?: boolean;
}

export class CreditDirectScriptLoadError extends Error {
  readonly attemptCount: number;
  readonly elapsedMs: number;
  readonly isOnline?: boolean;
  readonly preloadFailed?: boolean;

  constructor(message: string, diagnostics: CreditDirectScriptLoadDiagnostics) {
    super(message);
    this.name = 'CreditDirectScriptLoadError';
    this.attemptCount = diagnostics.attemptCount;
    this.elapsedMs = diagnostics.elapsedMs;
    if (diagnostics.isOnline !== undefined) {
      this.isOnline = diagnostics.isOnline;
    }
    if (diagnostics.preloadFailed !== undefined) {
      this.preloadFailed = diagnostics.preloadFailed;
    }
  }
}

export function getNavigatorOnlineStatus(): boolean | undefined {
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.onLine === 'boolean'
  ) {
    return navigator.onLine;
  }
  return undefined;
}

/**
 * Check if Credit Direct SDK is loaded
 */
export function isCreditDirectLoaded(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Connect' in window &&
    typeof (window as { Connect?: unknown }).Connect === 'function'
  );
}

function getExistingScript(): HTMLScriptElement | null {
  return document.querySelector<HTMLScriptElement>(
    CREDIT_DIRECT_SCRIPT_SELECTOR
  );
}

function createScriptElement(attempt: number): HTMLScriptElement {
  const script = document.createElement('script');
  script.src =
    attempt > 0
      ? `${CREDIT_DIRECT_SCRIPT_URL}?retry=${attempt}`
      : CREDIT_DIRECT_SCRIPT_URL;
  script.type = 'text/javascript';
  script.async = true;
  return script;
}

function removeFailedScript(script: HTMLScriptElement): void {
  script.dataset.creditDirectFailed = 'true';
  script.remove();
}

function removeStaleScripts(): void {
  document
    .querySelectorAll<HTMLScriptElement>(CREDIT_DIRECT_SCRIPT_SELECTOR)
    .forEach((script) => {
      removeFailedScript(script);
    });
}

function resolveScriptForAttempt(
  attachToExisting: boolean,
  attempt: number
): {
  attachedExisting: boolean;
  script: HTMLScriptElement;
} {
  if (!attachToExisting) {
    removeStaleScripts();
    return { attachedExisting: false, script: createScriptElement(attempt) };
  }

  const existing = getExistingScript();
  if (!existing) {
    return { attachedExisting: false, script: createScriptElement(attempt) };
  }

  if (existing.dataset.creditDirectFailed === 'true') {
    existing.remove();
    return { attachedExisting: false, script: createScriptElement(attempt) };
  }

  return { attachedExisting: true, script: existing };
}

export function loadSingleScriptAttempt(
  attachToExisting: boolean,
  attempt: number,
  onRegisterCancel?: (cancel: () => void) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (isCreditDirectLoaded()) {
      resolve();
      return;
    }

    const { attachedExisting, script } = resolveScriptForAttempt(
      attachToExisting,
      attempt
    );
    let settled = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
        timeoutId = undefined;
      }
      script.removeEventListener('load', handleLoad);
      script.removeEventListener('error', handleError);
    };

    const failAttempt = (reason: 'error' | 'timeout' | 'missing_global') => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      removeFailedScript(script);
      const message =
        reason === 'missing_global'
          ? 'Credit Direct SDK failed to load'
          : reason === 'timeout'
            ? 'Timed out loading Credit Direct script'
            : 'Failed to load Credit Direct script';
      reject(new Error(message));
    };

    onRegisterCancel?.(() => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      removeFailedScript(script);
      resolve();
    });

    const handleLoad = () => {
      if (settled) {
        return;
      }
      if (!isCreditDirectLoaded()) {
        failAttempt('missing_global');
        return;
      }
      settled = true;
      cleanup();
      resolve();
    };

    const handleError = () => {
      failAttempt('error');
    };

    const attemptTimeoutMs =
      SCRIPT_LOAD_ATTEMPT_TIMEOUTS_MS[attempt] ??
      SCRIPT_LOAD_ATTEMPT_TIMEOUTS_MS[
        SCRIPT_LOAD_ATTEMPT_TIMEOUTS_MS.length - 1
      ];

    script.addEventListener('load', handleLoad);
    script.addEventListener('error', handleError);
    timeoutId = setTimeout(() => {
      failAttempt('timeout');
    }, attemptTimeoutMs);

    if (!attachedExisting) {
      document.head.appendChild(script);
    }
  });
}

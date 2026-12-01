'use client';

import { runWhenPageActivated } from '@/lib/dom/run-when-page-activated';
import {
  hasGptPageInteracted,
  resolveGptIdleDelayMs,
} from './gpt-page-lifecycle';
import {
  configureGoogleTagServices,
  ensureAdConsentModeSynced,
  ensureGoogleTag,
  isGoogleTagServicesConfigured,
  setGoogleAdManagerPath,
} from './gpt-tag-configuration';
import {
  DEFAULT_GPT_IDLE_DELAY_MS,
  scheduleGptLoad,
} from './schedule-gpt-load';

const GPT_SCRIPT_SRC = 'https://securepubads.g.doubleclick.net/tag/js/gpt.js';

export { ensureGoogleTag, setGoogleAdManagerPath };

export interface EnsureGoogleAdManagerBootOptions {
  signal?: AbortSignal;
}

interface BootAttempt {
  promise: Promise<void>;
  waiters: number;
  scriptStarted: boolean;
  cancelSchedule: (() => void) | null;
  abort: () => void;
}

let activeAttempt: BootAttempt | null = null;

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Aborted', 'AbortError');
  }
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

function createBootAttempt(googletag: typeof window.googletag): BootAttempt {
  let resolveAttempt!: () => void;
  let rejectAttempt!: (error: unknown) => void;
  let settled = false;

  const attempt: BootAttempt = {
    promise: Promise.resolve(),
    waiters: 0,
    scriptStarted: false,
    cancelSchedule: null,
    abort: () => {
      if (settled || attempt.scriptStarted) {
        return;
      }
      settled = true;
      const cancel = attempt.cancelSchedule;
      attempt.cancelSchedule = null;
      cancel?.();
      if (activeAttempt === attempt) {
        activeAttempt = null;
      }
      rejectAttempt(createAbortError());
    },
  };

  const rawPromise = new Promise<void>((resolve, reject) => {
    resolveAttempt = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    rejectAttempt = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
  });

  attempt.promise = rawPromise.catch((error) => {
    if (activeAttempt === attempt) {
      activeAttempt = null;
    }
    throw error;
  });
  // Keep unused internal rejections quiet when every signalled waiter aborts.
  attempt.promise.catch(() => undefined);

  const configureServices = () => configureGoogleTagServices(resolveAttempt);
  const attachScript = (scriptEl: HTMLScriptElement) => {
    if (
      scriptEl.dataset.baciLoaded === 'true' ||
      typeof googletag.pubads === 'function'
    ) {
      configureServices();
      return;
    }

    scriptEl.addEventListener(
      'load',
      () => {
        scriptEl.dataset.baciLoaded = 'true';
        configureServices();
      },
      { once: true }
    );
    scriptEl.addEventListener(
      'error',
      () => {
        scriptEl.dataset.baciErrored = 'true';
        if (scriptEl.isConnected) {
          scriptEl.remove();
        }
        rejectAttempt(new Error('Failed to load Google Publisher Tag'));
      },
      { once: true }
    );
  };

  const injectOrAttachGptScript = () => {
    if (settled) return;
    attempt.scriptStarted = true;
    attempt.cancelSchedule = null;

    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GPT_SCRIPT_SRC}"]`
    );
    if (existing) {
      if (existing.dataset.baciErrored === 'true') {
        if (existing.isConnected) {
          existing.remove();
        }
      } else {
        attachScript(existing);
        return;
      }
    }

    const script = document.createElement('script');
    script.src = GPT_SCRIPT_SRC;
    script.async = true;
    script.type = 'text/javascript';
    script.dataset.baciGpt = 'true';
    attachScript(script);
    document.head.appendChild(script);
  };

  const existingScript = document.querySelector<HTMLScriptElement>(
    `script[src="${GPT_SCRIPT_SRC}"]`
  );
  if (existingScript && existingScript.dataset.baciErrored !== 'true') {
    attempt.scriptStarted = true;
    attachScript(existingScript);
  } else if (hasGptPageInteracted()) {
    attempt.cancelSchedule = runWhenPageActivated(() => {
      injectOrAttachGptScript();
    });
  } else {
    attempt.cancelSchedule = scheduleGptLoad(
      () => {
        injectOrAttachGptScript();
      },
      {
        idleDelayMs: resolveGptIdleDelayMs(DEFAULT_GPT_IDLE_DELAY_MS),
      }
    );
  }

  return attempt;
}

function awaitBootAttempt(
  attempt: BootAttempt,
  signal?: AbortSignal
): Promise<void> {
  if (!signal) {
    return attempt.promise;
  }

  return new Promise<void>((resolve, reject) => {
    let finished = false;
    const cleanup = () => {
      signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (finished) return;
      finished = true;
      cleanup();
      attempt.waiters = Math.max(0, attempt.waiters - 1);
      if (attempt.waiters === 0 && !attempt.scriptStarted) {
        attempt.abort();
      }
      reject(createAbortError());
    };

    signal.addEventListener('abort', onAbort, { once: true });

    void (async () => {
      try {
        await attempt.promise;
        if (!finished) {
          finished = true;
          cleanup();
          resolve();
        }
      } catch (error) {
        if (!finished) {
          finished = true;
          cleanup();
          reject(error);
        }
      }
    })();
  });
}

export function ensureGoogleAdManagerBoot(
  options?: EnsureGoogleAdManagerBootOptions
): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve();
  }

  if (options?.signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  ensureAdConsentModeSynced();

  const googletag = ensureGoogleTag();

  if (isGoogleTagServicesConfigured(googletag)) {
    return Promise.resolve();
  }

  const attempt = activeAttempt ?? createBootAttempt(googletag);
  activeAttempt = attempt;
  attempt.waiters += 1;

  return awaitBootAttempt(attempt, options?.signal);
}

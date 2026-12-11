// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';
import {
  createChunkLoadRecoveryHandlers,
  isChunkRecoveryReloadPending,
  resetChunkLoadRecoveryStateForTests,
} from './chunk-load-recovery';
import {
  createRuntime,
  installChunkRecoveryTestHooks,
} from './chunk-load-recovery.test-support';

installChunkRecoveryTestHooks();

describe('reload-pending state', () => {
  it('reports a pending reload only after recovery actually schedules one', () => {
    const { runtime } = createRuntime();
    const handlers = createChunkLoadRecoveryHandlers(runtime);

    expect(isChunkRecoveryReloadPending()).toBe(false);

    handlers.handleUnhandledRejection({
      reason: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/app.js'
      ),
    });

    expect(runtime.reload).toHaveBeenCalledTimes(1);
    expect(isChunkRecoveryReloadPending()).toBe(true);
  });

  it('stays pending across a burst of declined follow-up failures', () => {
    const { runtime } = createRuntime();
    const handlers = createChunkLoadRecoveryHandlers(runtime);
    const rejection = {
      reason: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/app.js'
      ),
    };

    handlers.handleUnhandledRejection(rejection);
    handlers.handleUnhandledRejection(rejection);

    expect(runtime.reload).toHaveBeenCalledTimes(1);
    expect(isChunkRecoveryReloadPending()).toBe(true);
  });

  it('is not pending on a fresh page load when the guard already declined the reload', () => {
    // Simulates the post-reload page: recovery module state is fresh but the
    // sessionStorage guard was consumed by the previous page's reload, so the
    // repeat failure must stay fully visible to error tracking.
    const { runtime, storage } = createRuntime();
    storage.set('baci:chunk-load-recovery:deploy-1::/checkout', '1');
    const handlers = createChunkLoadRecoveryHandlers(runtime);

    handlers.handleUnhandledRejection({
      reason: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/app.js'
      ),
    });

    expect(runtime.reload).not.toHaveBeenCalled();
    expect(runtime.sendTelemetry).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'skipped-already-attempted' })
    );
    expect(isChunkRecoveryReloadPending()).toBe(false);
  });

  it('expires when the scheduled reload never navigates', () => {
    let nowMs = 1_000_000;
    const { runtime } = createRuntime({ getNow: () => nowMs });
    const handlers = createChunkLoadRecoveryHandlers(runtime);

    handlers.handleUnhandledRejection({
      reason: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/app.js'
      ),
    });
    expect(isChunkRecoveryReloadPending(nowMs)).toBe(true);

    nowMs += 11_000;

    expect(isChunkRecoveryReloadPending(nowMs)).toBe(false);
  });

  it('is not pending when recovery declines for offline clients', () => {
    const { runtime } = createRuntime({ isOffline: () => true });
    const handlers = createChunkLoadRecoveryHandlers(runtime);

    handlers.handleUnhandledRejection({
      reason: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/app.js'
      ),
    });

    expect(runtime.reload).not.toHaveBeenCalled();
    expect(isChunkRecoveryReloadPending()).toBe(false);
  });

  it('is not set by unrelated runtime errors', () => {
    const { runtime } = createRuntime();
    const handlers = createChunkLoadRecoveryHandlers(runtime);

    handlers.handleWindowError({
      error: new Error('maximumFractionDigits value is out of range'),
      message: 'maximumFractionDigits value is out of range',
    });

    expect(isChunkRecoveryReloadPending()).toBe(false);
  });
});

describe('chunk recovery loop protection', () => {
  it('deduplicates repeated declined recovery telemetry within a single page load', () => {
    const { runtime } = createRuntime({ isOffline: () => true });
    const handlers = createChunkLoadRecoveryHandlers(runtime);
    const rejection = {
      reason: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/app.js?dpl=deploy-1'
      ),
    };

    handlers.handleUnhandledRejection(rejection);
    handlers.handleUnhandledRejection(rejection);
    handlers.handleUnhandledRejection(rejection);

    expect(runtime.sendTelemetry).toHaveBeenCalledTimes(1);
    expect(runtime.sendTelemetry).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'skipped-offline' })
    );
  });

  it('suppresses sibling chunk failures and duplicate beacons while a reload is already pending', () => {
    const { runtime } = createRuntime();
    const handlers = createChunkLoadRecoveryHandlers(runtime);
    const scriptA = document.createElement('script');
    scriptA.src = '/_next/static/chunks/a.js?dpl=deploy-1';
    const scriptB = document.createElement('script');
    scriptB.src = '/_next/static/chunks/b.js?dpl=deploy-1';

    handlers.handleWindowError({
      error: undefined,
      message: undefined as unknown as string,
      target: scriptA,
    });
    handlers.handleWindowError({
      error: undefined,
      message: undefined as unknown as string,
      target: scriptB,
    });

    expect(runtime.reload).toHaveBeenCalledTimes(1);
    expect(runtime.sendTelemetry).toHaveBeenCalledTimes(1);
    expect(runtime.sendTelemetry).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'reload' })
    );
  });

  it('cancels deferred resource-error recovery when the page begins unloading', () => {
    vi.useFakeTimers();
    try {
      const { runtime } = createRuntime({ resourceErrorDeferMs: 150 });
      const handlers = createChunkLoadRecoveryHandlers(runtime);
      const script = document.createElement('script');
      script.src = '/_next/static/chunks/nav-abort.js?dpl=deploy-1';

      handlers.handleWindowError({
        error: undefined,
        message: undefined as unknown as string,
        target: script,
      });
      handlers.handlePageUnload();
      vi.advanceTimersByTime(200);

      expect(runtime.reload).not.toHaveBeenCalled();
      expect(runtime.sendTelemetry).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('resumes deferred resource recovery after a cached page is restored', () => {
    vi.useFakeTimers();
    try {
      const { runtime } = createRuntime({ resourceErrorDeferMs: 150 });
      const handlers = createChunkLoadRecoveryHandlers(runtime);
      const script = document.createElement('script');
      script.src = '/_next/static/chunks/app.js?dpl=deploy-1';
      const resourceError = { error: undefined, message: '', target: script };

      handlers.handleWindowError(resourceError);
      handlers.handlePageUnload();
      handlers.handleWindowError(resourceError);
      vi.advanceTimersByTime(200);
      expect(runtime.reload).not.toHaveBeenCalled();

      handlers.handlePageShow();
      handlers.handleWindowError(resourceError);
      vi.advanceTimersByTime(200);
      expect(runtime.reload).toHaveBeenCalledTimes(1);
      expect(runtime.sendTelemetry).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('deduplicates declined telemetry across reloads for the same storage key', () => {
    const sharedStorage = new Map<string, string>([
      ['baci:chunk-load-recovery:deploy-1::/checkout/bnpl', '1'],
    ]);
    const makeRuntime = () =>
      createRuntime({
        getPathname: () => '/checkout/bnpl',
        getSessionStorage: () => ({
          getItem: (key: string) => sharedStorage.get(key) ?? null,
          setItem: (key: string, value: string) => {
            sharedStorage.set(key, value);
          },
        }),
      });
    const rejection = {
      reason: new Error(
        'ChunkLoadError: Failed to load chunk /_next/static/chunks/bnpl.js?dpl=deploy-1'
      ),
    };

    const first = makeRuntime();
    createChunkLoadRecoveryHandlers(first.runtime).handleUnhandledRejection(
      rejection
    );

    // Simulate a second page load on the same tab/path where in-memory state resets.
    resetChunkLoadRecoveryStateForTests();
    const second = makeRuntime();
    createChunkLoadRecoveryHandlers(second.runtime).handleUnhandledRejection(
      rejection
    );

    expect(first.runtime.sendTelemetry).toHaveBeenCalledTimes(1);
    expect(second.runtime.sendTelemetry).not.toHaveBeenCalled();
  });
});

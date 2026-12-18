import { describe, expect, it } from 'vitest';
import {
  GiglBenchmarkTimeoutAbortError,
  isGiglTimeoutOrAbortError,
  MAX_CONCURRENT_SCHEMA_GIGL_QUOTES,
  withGiglWaveTimeout,
  withGlobalSchemaQuoteSlot,
} from './gigl-schema-quote-scheduler';

describe('gigl-schema-quote-scheduler', () => {
  it('caps concurrent quote execution at MAX_CONCURRENT_SCHEMA_GIGL_QUOTES across bursts', async () => {
    let active = 0;
    let peak = 0;
    const tasks = Array.from({ length: 40 }, () =>
      withGlobalSchemaQuoteSlot(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
      })
    );
    await Promise.all(tasks);
    expect(peak).toBeLessThanOrEqual(MAX_CONCURRENT_SCHEMA_GIGL_QUOTES);
  });

  it('aborts the wave signal and rejects with GiglBenchmarkTimeoutAbortError on timeout', async () => {
    const parent = new AbortController();
    let capturedSignal: AbortSignal | undefined;
    await expect(
      withGiglWaveTimeout(
        (signal) => {
          capturedSignal = signal;
          return new Promise(() => undefined);
        },
        10,
        parent.signal
      )
    ).rejects.toBeInstanceOf(GiglBenchmarkTimeoutAbortError);
    expect(capturedSignal?.aborted).toBe(true);
    expect(
      isGiglTimeoutOrAbortError(new GiglBenchmarkTimeoutAbortError())
    ).toBe(true);
    const providerTimeoutError = new Error('GIGL stations request timed out');
    providerTimeoutError.name = 'TimeoutError';
    expect(isGiglTimeoutOrAbortError(providerTimeoutError)).toBe(true);
    const abortError = new Error('GIGL request aborted');
    abortError.name = 'AbortError';
    expect(isGiglTimeoutOrAbortError(abortError)).toBe(true);
  });

  it('removes aborted queued waiters immediately so live waiters acquire freed slots without starvation', async () => {
    const activeGates = Array.from(
      { length: MAX_CONCURRENT_SCHEMA_GIGL_QUOTES },
      () => {
        let release!: () => void;
        const promise = new Promise<void>((resolve) => {
          release = resolve;
        });
        return { promise, release };
      }
    );

    const activeRuns = activeGates.map((gate) =>
      withGlobalSchemaQuoteSlot(() => gate.promise)
    );

    const canceledControllers = Array.from(
      { length: MAX_CONCURRENT_SCHEMA_GIGL_QUOTES },
      () => new AbortController()
    );
    const canceledRuns = canceledControllers.map((controller) =>
      withGlobalSchemaQuoteSlot(async () => 'canceled', controller.signal)
    );

    for (const controller of canceledControllers) {
      controller.abort();
    }

    await Promise.all(
      canceledRuns.map((run) =>
        expect(run).rejects.toBeInstanceOf(GiglBenchmarkTimeoutAbortError)
      )
    );

    let liveWaiterStarted = false;
    const liveRun = withGlobalSchemaQuoteSlot(async () => {
      liveWaiterStarted = true;
      return 'live-ok';
    });

    // Releasing just ONE active task must immediately hand the slot to liveRun
    // rather than being swallowed by any of the 16 previously aborted waiters.
    activeGates[0]?.release();
    await expect(liveRun).resolves.toBe('live-ok');
    expect(liveWaiterStarted).toBe(true);

    for (const gate of activeGates.slice(1)) {
      gate.release();
    }
    await Promise.all(activeRuns);
  });
});

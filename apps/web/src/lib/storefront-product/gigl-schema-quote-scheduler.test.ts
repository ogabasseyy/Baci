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
  });
});

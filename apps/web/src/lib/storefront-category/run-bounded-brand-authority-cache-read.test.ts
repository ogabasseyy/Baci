import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BRAND_AUTHORITY_CACHE_TIMEOUT_MS,
  runBoundedBrandAuthorityCacheRead,
} from './run-bounded-brand-authority-cache-read';

describe('runBoundedBrandAuthorityCacheRead', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('normalizes AbortError rejections to TimeoutError after the deadline fires', async () => {
    vi.useFakeTimers();
    const pending = runBoundedBrandAuthorityCacheRead(true, (signal) => {
      return new Promise((_, reject) => {
        signal?.addEventListener(
          'abort',
          () => reject(new DOMException('aborted', 'AbortError')),
          { once: true }
        );
      });
    });
    const assertion = expect(pending).rejects.toMatchObject({
      name: 'TimeoutError',
    });
    await vi.advanceTimersByTimeAsync(BRAND_AUTHORITY_CACHE_TIMEOUT_MS);
    await assertion;
  });

  it('preserves a genuine database error even when deadline.signal aborts in the same tick', async () => {
    vi.useFakeTimers();
    const dbError = Object.assign(
      new Error('canceling statement due to statement timeout'),
      { code: '57014' }
    );
    const pending = runBoundedBrandAuthorityCacheRead(true, (signal) => {
      return new Promise((_, reject) => {
        // Inside createStorefrontReadDeadline, controller.abort(reason) sets signal.aborted = true
        // and synchronously notifies listeners before deadline.promise rejects.
        signal?.addEventListener('abort', () => reject(dbError), {
          once: true,
        });
      });
    });
    const assertion = expect(pending).rejects.toBe(dbError);
    await vi.advanceTimersByTimeAsync(BRAND_AUTHORITY_CACHE_TIMEOUT_MS);
    await assertion;
  });
});

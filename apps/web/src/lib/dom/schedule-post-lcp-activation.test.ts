// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest';
import { schedulePostLcpActivation } from './schedule-post-lcp-activation';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function leaveLcpPending() {
  vi.useFakeTimers();
  vi.stubGlobal(
    'PerformanceObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
}

it('runs once when the activated page reaches the LCP backstop', async () => {
  leaveLcpPending();
  const run = vi.fn();
  schedulePostLcpActivation(run, { flushOnPageHide: true });
  await vi.advanceTimersByTimeAsync(4999);
  expect(run).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  window.dispatchEvent(new Event('pagehide'));
  expect(run).toHaveBeenCalledOnce();
});

it('flushes on page hide while a deferred import can still start', async () => {
  leaveLcpPending();
  const run = vi.fn();
  schedulePostLcpActivation(run, { flushOnPageHide: true });
  window.dispatchEvent(new Event('pagehide'));
  expect(run).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(5000);
  expect(run).toHaveBeenCalledOnce();
});

it('drops the wait and does not flush a disposed registration', async () => {
  leaveLcpPending();
  const run = vi.fn();
  const cancel = schedulePostLcpActivation(run, { flushOnPageHide: true });
  cancel();
  window.dispatchEvent(new Event('pagehide'));
  await vi.advanceTimersByTimeAsync(5000);
  expect(run).not.toHaveBeenCalled();
});

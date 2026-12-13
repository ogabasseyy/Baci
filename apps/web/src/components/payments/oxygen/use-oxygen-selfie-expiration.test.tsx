import {
  resetOxygenServerClock,
  syncOxygenServerClockFromHeader,
} from '@baci/shared/oxygen';
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useOxygenSelfieExpiration } from './use-oxygen-selfie-expiration';

afterEach(() => {
  resetOxygenServerClock();
  vi.useRealTimers();
});
it('returns the latest usable link immediately and remembers it after expiry', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-05T12:00:00Z'));
  const url = (seconds: number) =>
    `https://selfie.example/?securityToken=a.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + seconds }))}.c`;
  const first = url(30);
  const next = url(60);
  const { result, rerender } = renderHook(
    (link) => useOxygenSelfieExpiration(link, true, true),
    { initialProps: first }
  );
  expect(result.current.lastUsableSelfie).toBe(first);
  rerender(next);
  expect(result.current.lastUsableSelfie).toBe(next);
  act(() => vi.advanceTimersByTime(61000));
  expect(result.current.expiredSelfie).toBe(true);
  expect(result.current.lastUsableSelfie).toBe(next);
});

it('discards stale timer ticks when a fast device clock is corrected back to UTC', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-13T10:12:20Z'));
  syncOxygenServerClockFromHeader('Sun, 13 Dec 2026 09:16:23 GMT');

  const makeUrl = (expIso: string) =>
    `https://selfie.example/?securityToken=a.${btoa(JSON.stringify({ exp: Math.floor(Date.parse(expIso) / 1000) }))}.c`;
  const first = makeUrl('2026-12-13T09:17:23Z');
  const { result, rerender, unmount } = renderHook(
    (link) => useOxygenSelfieExpiration(link, true, true),
    { initialProps: first }
  );

  // Timer fires while device clock is still +56m fast, storing a local 10:13:20Z tick.
  act(() => vi.advanceTimersByTime(61_000));
  expect(result.current.expiredSelfie).toBe(true);

  // Customer enables automatic time (local clock jumps back to real UTC 09:17:24Z)
  // and receives a fresh 5-minute selfie link with a calibrated Date header.
  vi.setSystemTime(new Date('2026-12-13T09:17:24Z'));
  const fresh = makeUrl('2026-12-13T09:22:24Z');
  act(() => {
    syncOxygenServerClockFromHeader('Sun, 13 Dec 2026 09:17:24 GMT');
  });
  rerender(fresh);

  expect(result.current.expiredSelfie).toBe(false);
  expect(result.current.lastUsableSelfie).toBe(fresh);

  act(() => vi.advanceTimersByTime(300_000));
  expect(result.current.expiredSelfie).toBe(true);
  unmount();
});

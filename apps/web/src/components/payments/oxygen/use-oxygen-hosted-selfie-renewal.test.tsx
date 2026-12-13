import {
  resetOxygenServerClock,
  syncOxygenServerClockFromHeader,
} from '@baci/shared/oxygen';
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useOxygenHostedSelfieRenewal } from './use-oxygen-hosted-selfie-renewal';

afterEach(() => {
  resetOxygenServerClock();
  vi.useRealTimers();
});

it('reports renewal failures and confirms a successful explicit retry', async () => {
  const renew = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce('confirmed');
  const confirmed = vi.fn();
  const { result, unmount } = renderHook(() =>
    useOxygenHostedSelfieRenewal(
      'https://selfie.example/session',
      true,
      renew,
      confirmed
    )
  );
  await act(async () => {
    result.current.retry();
  });
  expect(result.current.error).toContain('could not renew');
  await act(async () => {
    result.current.retry();
  });
  expect(confirmed).toHaveBeenCalledOnce();
  unmount();
  expect(renew.mock.calls[1][1].aborted).toBe(true);
});

it('does not treat a fresh 5-minute selfie link as expired when device clock is +56m fast', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-13T10:12:20Z'));
  syncOxygenServerClockFromHeader('Sun, 13 Dec 2026 09:16:23 GMT');

  const exp = Math.floor(Date.parse('2026-12-13T09:21:23Z') / 1000);
  const url = `https://selfie.example/?securityToken=a.${btoa(JSON.stringify({ exp }))}.c`;
  const renew = vi.fn().mockResolvedValue('renewed');
  const confirmed = vi.fn();

  const { result, unmount } = renderHook(() =>
    useOxygenHostedSelfieRenewal(url, true, renew, confirmed)
  );

  expect(result.current.expired).toBe(false);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(299_000);
  });
  expect(result.current.expired).toBe(false);
  expect(renew).not.toHaveBeenCalled();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
  });
  expect(result.current.expired).toBe(true);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(renew).toHaveBeenCalledTimes(1);
  unmount();
});

it('discards stale checked timestamps when a fast device clock is corrected back to UTC', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-13T10:12:20Z'));
  syncOxygenServerClockFromHeader('Sun, 13 Dec 2026 09:16:23 GMT');

  const makeUrl = (expIso: string) =>
    `https://selfie.example/?securityToken=a.${btoa(JSON.stringify({ exp: Math.floor(Date.parse(expIso) / 1000) }))}.c`;
  const renew = vi.fn().mockResolvedValue('renewed');
  const confirmed = vi.fn();

  const { result, rerender, unmount } = renderHook(
    ({ link }) => useOxygenHostedSelfieRenewal(link, true, renew, confirmed),
    { initialProps: { link: makeUrl('2026-12-13T09:17:23Z') } }
  );

  await act(async () => {
    await vi.advanceTimersByTimeAsync(61_000);
  });
  expect(result.current.expired).toBe(true);

  vi.setSystemTime(new Date('2026-12-13T09:17:24Z'));
  act(() => {
    syncOxygenServerClockFromHeader('Sun, 13 Dec 2026 09:17:24 GMT');
  });
  rerender({ link: makeUrl('2026-12-13T09:22:24Z') });

  expect(result.current.expired).toBe(false);
  unmount();
});

import { afterEach, expect, it, vi } from 'vitest';
import { subscribeToSantaHolidayClock } from './subscribe-to-santa-holiday-clock';

afterEach(() => vi.useRealTimers());

it('refreshes immediately when mounted at exact Lagos midnight', () => {
  vi.useFakeTimers();
  const openingTime = new Date('2026-12-24T23:00:00.000Z');
  vi.setSystemTime(openingTime);
  const refresh = vi.fn();

  const unsubscribe = subscribeToSantaHolidayClock(refresh);
  try {
    expect(refresh).toHaveBeenCalledExactlyOnceWith(openingTime);

    vi.advanceTimersByTime(86_400_000 - 1);
    expect(refresh).toHaveBeenCalledOnce();
  } finally {
    unsubscribe();
  }
});

it('wakes only at the next Lagos midnight while the tab stays open', () => {
  vi.useFakeTimers();
  const afternoon = new Date('2026-12-24T15:00:00.000Z');
  const midnight = new Date('2026-12-24T23:00:00.000Z');
  vi.setSystemTime(afternoon);
  const refresh = vi.fn();

  const unsubscribe = subscribeToSantaHolidayClock(refresh);
  try {
    vi.advanceTimersByTime(midnight.getTime() - afternoon.getTime() - 1);
    expect(refresh).toHaveBeenCalledOnce();

    vi.advanceTimersByTime(1);
    expect(refresh).toHaveBeenNthCalledWith(2, midnight);
  } finally {
    unsubscribe();
  }
});

it('schedules a prompt refresh even if the initial update crosses Lagos midnight', () => {
  const beforeMidnight = new Date('2026-12-24T22:59:59.999Z');
  const midnight = new Date('2026-12-24T23:00:00.000Z');
  vi.useFakeTimers();
  vi.setSystemTime(beforeMidnight);
  const refresh = vi.fn().mockImplementationOnce(() => {
    vi.setSystemTime(midnight);
  });

  const unsubscribe = subscribeToSantaHolidayClock(refresh);
  try {
    vi.advanceTimersByTime(1);

    expect(refresh).toHaveBeenNthCalledWith(1, beforeMidnight);
    expect(refresh).toHaveBeenNthCalledWith(2, new Date(midnight.getTime() + 1));
  } finally {
    unsubscribe();
  }
});

it('detaches its listeners and timer when the page stops observing the clock', () => {
  vi.useFakeTimers();
  const refresh = vi.fn();

  subscribeToSantaHolidayClock(refresh)();
  window.dispatchEvent(new Event('focus'));
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(60_000);

  expect(refresh).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('refreshes on visibility changes when the shopper returns to the tab', () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, 'visibilityState', 'get');
  const refresh = vi.fn();
  const unsubscribe = subscribeToSantaHolidayClock(refresh);

  try {
    visibility.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(refresh).toHaveBeenCalledOnce();

    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(refresh).toHaveBeenCalledTimes(2);
  } finally {
    unsubscribe();
    visibility.mockRestore();
  }
});

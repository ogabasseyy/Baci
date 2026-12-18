import { act, renderHook } from '@testing-library/react';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSantaHolidayState } from './use-santa-holiday-state';

const coming = { phase: 'coming', showSavingsBanner: true } as const;
const wishes = { phase: 'wishes', showSavingsBanner: true } as const;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-24T22:59:59.999Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('renders the supplied server state when enabled and hides it when disabled', () => {
  function Probe({ enabled }: { enabled: boolean }) {
    const state = useSantaHolidayState(enabled, wishes);
    return createElement('span', null, `${state.phase}:${state.showSavingsBanner}`);
  }

  expect(renderToString(createElement(Probe, { enabled: true }))).toContain(
    'wishes:true'
  );
  expect(renderToString(createElement(Probe, { enabled: false }))).toContain(
    'off:false'
  );
  expect(vi.getTimerCount()).toBe(0);
});

it('updates at midnight on December 25 in Lagos', () => {
  const { result } = renderHook(() => useSantaHolidayState());
  expect(result.current).toEqual(coming);

  act(() => vi.advanceTimersByTime(1));

  expect(result.current).toEqual(wishes);
});

it.each(['focus', 'visibilitychange'] as const)(
  'refreshes on %s if the browser paused the timer',
  (eventName) => {
    const { result } = renderHook(() => useSantaHolidayState());
    vi.setSystemTime(new Date('2026-12-25T23:00:30Z'));
    expect(result.current).toEqual(coming);

    act(() => {
      const target = eventName === 'focus' ? window : document;
      target.dispatchEvent(new Event(eventName));
    });

    expect(result.current).toEqual({
      phase: 'wishes',
      showSavingsBanner: false,
    });
    expect(vi.getTimerCount()).toBe(1);
  }
);

it('removes refresh listeners and the timer when disabled or unmounted', () => {
  const addWindowListener = vi.spyOn(window, 'addEventListener');
  const addDocumentListener = vi.spyOn(document, 'addEventListener');
  const removeWindowListener = vi.spyOn(window, 'removeEventListener');
  const removeDocumentListener = vi.spyOn(document, 'removeEventListener');
  const { result, rerender, unmount } = renderHook(
    ({ enabled }) => useSantaHolidayState(enabled, wishes),
    { initialProps: { enabled: false } }
  );

  expect(result.current).toEqual({ phase: 'off', showSavingsBanner: false });
  expect(vi.getTimerCount()).toBe(0);

  rerender({ enabled: true });
  expect(result.current).toEqual(coming);
  const focusListener = addWindowListener.mock.calls.find(
    ([eventName]) => eventName === 'focus'
  )?.[1];
  const visibilityListener = addDocumentListener.mock.calls.find(
    ([eventName]) => eventName === 'visibilitychange'
  )?.[1];
  expect(focusListener).toBeTypeOf('function');
  expect(visibilityListener).toBeTypeOf('function');
  expect(vi.getTimerCount()).toBe(1);

  rerender({ enabled: false });
  expect(result.current).toEqual({ phase: 'off', showSavingsBanner: false });
  expect(removeWindowListener).toHaveBeenCalledWith('focus', focusListener);
  expect(removeDocumentListener).toHaveBeenCalledWith(
    'visibilitychange',
    visibilityListener
  );
  expect(vi.getTimerCount()).toBe(0);

  rerender({ enabled: true });
  expect(vi.getTimerCount()).toBe(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
  expect(
    removeWindowListener.mock.calls.filter(([eventName]) => eventName === 'focus')
  ).toHaveLength(2);
  expect(
    removeDocumentListener.mock.calls.filter(
      ([eventName]) => eventName === 'visibilitychange'
    )
  ).toHaveLength(2);
});

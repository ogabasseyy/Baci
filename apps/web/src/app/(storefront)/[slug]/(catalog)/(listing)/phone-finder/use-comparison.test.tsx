import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { phone, pro } from './fixtures';
import { useComparison } from './use-comparison';

const phones = [phone, pro];
const original = window.location.href;
const state = window.history.state;
afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(state, '', original);
});

it('syncs picker, ordered comparison and finder without losing history state', () => {
  window.history.replaceState({ key: 1 }, '', '/phone-finder?ref=shop#specs');
  const { result } = renderHook(() => useComparison(phones, [], true));
  expect(window.location.search).toBe('?ref=shop&compare=pick');
  act(() => {
    result.current.setPair([pro, phone]);
    result.current.setStep(4);
  });
  expect(new URL(window.location.href).searchParams.get('compare')).toBe('b,a');
  act(() => result.current.setStep(0));
  expect(window.location.search).toBe('?ref=shop');
  expect(window.location.hash).toBe('#specs');
  expect(window.history.state).toEqual({ key: 1 });
});

it('migrates valid legacy pairs and removes the listener on unmount', () => {
  window.history.replaceState(null, '', '/phone-finder#a,b');
  const add = vi.spyOn(window, 'addEventListener');
  const remove = vi.spyOn(window, 'removeEventListener');
  const { result, unmount } = renderHook(() =>
    useComparison(phones, [], false)
  );
  expect(result.current.step).toBe(4);
  expect(result.current.pair).toEqual(phones);
  expect(window.location.hash).toBe('');
  function change(hash: string) {
    act(() => {
      window.history.replaceState(null, '', hash);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
  }
  change('#b,a');
  expect(result.current.pair).toEqual([pro, phone]);
  expect(window.location.search).toBe('?compare=b%2Ca');
  change('#b,b');
  change('#a,missing');
  expect(result.current.pair).toEqual([pro, phone]);
  const listener = add.mock.calls.find(
    ([event]) => event === 'hashchange'
  )?.[1];
  expect(listener).toBeTypeOf('function');
  unmount();
  expect(remove).toHaveBeenCalledWith('hashchange', listener);
});

it('keeps unrelated comma-separated anchors on an ordinary finder visit', () => {
  window.history.replaceState(null, '', '/phone-finder#size,color');
  const { result } = renderHook(() => useComparison(phones, [], false));
  expect(result.current.step).toBe(0);
  expect(window.location.hash).toBe('#size,color');
});

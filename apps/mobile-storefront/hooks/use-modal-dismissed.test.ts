import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { MODAL_DISMISS_FALLBACK_MS } from '@/constants/modal-dismiss';
import { useModalDismissed } from './use-modal-dismissed';

describe('useModalDismissed', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('keeps isModalActive true after close until onModalDismiss fires', () => {
    const { result, rerender } = renderHook<
      ReturnType<typeof useModalDismissed>,
      { visible: boolean }
    >(({ visible }) => useModalDismissed(visible), {
      initialProps: { visible: false },
    });

    expect(result.current.isModalActive).toBe(false);

    rerender({ visible: true });
    expect(result.current.isModalActive).toBe(true);

    rerender({ visible: false });
    expect(result.current.isModalActive).toBe(true);

    act(() => {
      result.current.onModalDismiss();
    });
    expect(result.current.isModalActive).toBe(false);
  });

  it('releases isModalActive via fallback timeout when onModalDismiss never fires', () => {
    const { result, rerender } = renderHook<
      ReturnType<typeof useModalDismissed>,
      { visible: boolean }
    >(({ visible }) => useModalDismissed(visible), {
      initialProps: { visible: true },
    });

    expect(result.current.isModalActive).toBe(true);

    rerender({ visible: false });
    expect(result.current.isModalActive).toBe(true);

    act(() => {
      jest.advanceTimersByTime(MODAL_DISMISS_FALLBACK_MS);
    });
    expect(result.current.isModalActive).toBe(false);
  });
});

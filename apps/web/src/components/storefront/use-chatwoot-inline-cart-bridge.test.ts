import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  cached: null as (() => null) | null,
  load: vi.fn<() => Promise<(() => null) | null>>(),
}));

vi.mock('./chatwoot-inline-cart-bridge-loader', () => ({
  getCachedChatwootInlineCartBridge: () => mocks.cached,
  loadChatwootInlineCartBridge: () => mocks.load(),
}));

import { useChatwootInlineCartBridge } from './use-chatwoot-inline-cart-bridge';

describe('useChatwootInlineCartBridge', () => {
  beforeEach(() => {
    mocks.cached = null;
    mocks.load.mockReset();
  });

  it('does not load when disabled and returns the bridge once enabled', async () => {
    const MockBridge = () => null;
    mocks.load.mockResolvedValueOnce(MockBridge);

    const { result, rerender } = renderHook(
      ({ enabled }) => useChatwootInlineCartBridge(enabled),
      { initialProps: { enabled: false } }
    );

    expect(result.current).toBeNull();
    expect(mocks.load).not.toHaveBeenCalled();

    rerender({ enabled: true });

    await waitFor(() => {
      expect(result.current).toBe(MockBridge);
    });
    expect(mocks.load).toHaveBeenCalledTimes(1);
  });

  it('recovers and returns the bridge after a chunk failure when the browser comes back online', async () => {
    const RecoveredBridge = () => null;
    mocks.load
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(RecoveredBridge);

    const { result } = renderHook(() => useChatwootInlineCartBridge(true));

    await waitFor(() => {
      expect(mocks.load).toHaveBeenCalledTimes(1);
    });
    expect(result.current).toBeNull();

    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(result.current).toBe(RecoveredBridge);
    });
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });
});

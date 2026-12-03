import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchDeviceSuggestions } from './fetch-imei-device-suggestions';
import type { ProductSuggestion } from './imei-checker-types';
import { useImeiDeviceSuggestions } from './use-imei-device-suggestions';
vi.mock('./fetch-imei-device-suggestions', () => ({
  fetchDeviceSuggestions: vi.fn(),
}));
const suggestion = { id: 'phone', name: 'Phone' };
beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(fetchDeviceSuggestions).mockReset();
});
afterEach(() => vi.useRealTimers());
async function enter(
  result: ReturnType<
    typeof renderHook<ReturnType<typeof useImeiDeviceSuggestions>, unknown>
  >['result'],
  text: string
) {
  act(() => result.current.onQueryChange(text));
  await act(async () => {
    vi.advanceTimersByTime(300);
  });
}
describe('IMEI device suggestions', () => {
  it('does not request products without a resolved merchant', async () => {
    const { result } = renderHook(() => useImeiDeviceSuggestions(undefined));
    await enter(result, 'phone');
    expect(fetchDeviceSuggestions).not.toHaveBeenCalled();
  });
  it('ignores an older query response and aborts the old request', async () => {
    let resolveOld: ((items: ProductSuggestion[]) => void) | undefined;
    vi.mocked(fetchDeviceSuggestions)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          })
      )
      .mockResolvedValueOnce([{ id: 'new', name: 'New Phone' }]);
    const { result } = renderHook(() => useImeiDeviceSuggestions('merchant'));
    await enter(result, 'old');
    const oldSignal = vi.mocked(fetchDeviceSuggestions).mock.calls[0]?.[2];
    await enter(result, 'new');
    expect(oldSignal?.aborted).toBe(true);
    expect(result.current.suggestions).toEqual([
      { id: 'new', name: 'New Phone' },
    ]);
    await act(async () => resolveOld?.([suggestion]));
    expect(result.current.suggestions).toEqual([
      { id: 'new', name: 'New Phone' },
    ]);
  });
  it('clears the selected confirmation and stale suggestions immediately on edit', async () => {
    vi.mocked(fetchDeviceSuggestions).mockResolvedValue([suggestion]);
    const { result } = renderHook(() => useImeiDeviceSuggestions('merchant'));
    await enter(result, 'phone');
    act(() => result.current.onSelectSuggestion(suggestion));
    expect(result.current.selectedDeviceSuggestion).toEqual(suggestion);
    act(() => result.current.onQueryChange('other'));
    expect(result.current.selectedDeviceSuggestion).toBeNull();
    expect(result.current.suggestions).toEqual([]);
  });
  it('does not show an earlier merchant suggestion after context changes', async () => {
    vi.mocked(fetchDeviceSuggestions).mockResolvedValue([suggestion]);
    const { result, rerender } = renderHook(
      ({ merchantId }) => useImeiDeviceSuggestions(merchantId),
      { initialProps: { merchantId: 'first' } }
    );
    await enter(result, 'phone');
    act(() => result.current.onSelectSuggestion(suggestion));
    rerender({ merchantId: 'second' });
    expect(result.current.selectedDeviceSuggestion).toBeNull();
    expect(result.current.suggestions).toEqual([]);
  });
});

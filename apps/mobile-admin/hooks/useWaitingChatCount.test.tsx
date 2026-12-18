import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  merchant: vi.fn(),
  fetchWaitingCount: vi.fn(),
}));

vi.mock('@/hooks/useMerchant', () => ({
  useMerchant: () => mocks.merchant(),
}));
vi.mock('@/lib/merchant-inbox-extra-api', () => ({
  fetchInboxWaitingCount: mocks.fetchWaitingCount,
}));

import { useWaitingChatCount } from './useWaitingChatCount';

function renderWaitingCount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useWaitingChatCount(), { wrapper });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.merchant.mockReturnValue({ merchant: { id: 'm1' } });
});

describe('useWaitingChatCount', () => {
  it('reads the lightweight waiting count endpoint for the signed-in store', async () => {
    mocks.fetchWaitingCount.mockResolvedValue({ count: 3, hasMore: false });

    const { result } = renderWaitingCount();

    await waitFor(() =>
      expect(result.current).toEqual({ count: 3, hasMore: false })
    );
    expect(mocks.fetchWaitingCount).toHaveBeenCalledOnce();
  });

  it('reports hasMore when the waiting count exceeds a single page', async () => {
    mocks.fetchWaitingCount.mockResolvedValue({ count: 25, hasMore: true });

    const { result } = renderWaitingCount();

    await waitFor(() =>
      expect(result.current).toEqual({ count: 25, hasMore: true })
    );
  });

  it('returns zero while loading, when signed out, or on error', async () => {
    mocks.merchant.mockReturnValue({ merchant: null });
    const signedOut = renderWaitingCount();
    expect(signedOut.result.current).toEqual({ count: 0, hasMore: false });
    expect(mocks.fetchWaitingCount).not.toHaveBeenCalled();

    mocks.merchant.mockReturnValue({ merchant: { id: 'm1' } });
    mocks.fetchWaitingCount.mockRejectedValue(new Error('down'));
    const errored = renderWaitingCount();
    await waitFor(() => expect(mocks.fetchWaitingCount).toHaveBeenCalledOnce());
    expect(errored.result.current).toEqual({ count: 0, hasMore: false });
  });
});

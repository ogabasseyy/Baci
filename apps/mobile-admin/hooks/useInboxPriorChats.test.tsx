import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ fetchPrior: vi.fn() }));

vi.mock('@/lib/merchant-inbox-extra-api', () => ({
  fetchInboxPriorConversations: mocks.fetchPrior,
}));

import { useInboxPriorChats } from './useInboxPriorChats';

function setup(contactId: number | undefined) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(
    () =>
      useInboxPriorChats({ conversationId: 9, merchantId: 'm1', contactId }),
    { wrapper }
  );
}

beforeEach(() => vi.clearAllMocks());

describe('useInboxPriorChats', () => {
  it('fetches prior conversations when contactId is present', async () => {
    mocks.fetchPrior.mockResolvedValue([{ id: 3, status: 'resolved' }]);
    const { result } = setup(55);

    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(mocks.fetchPrior).toHaveBeenCalledWith(9);
  });

  it('stays disabled when contactId is missing', () => {
    const { result } = setup(undefined);
    expect(result.current.isLoading).toBe(false);
    expect(mocks.fetchPrior).not.toHaveBeenCalled();
  });

  it('surfaces errors without crashing', async () => {
    mocks.fetchPrior.mockRejectedValue(new Error('unavailable'));
    const { result } = setup(55);

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});

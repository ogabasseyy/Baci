import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { stopMock, sendMessageMock, setMessagesMock, clearErrorMock } =
  vi.hoisted(() => ({
    stopMock: vi.fn(),
    sendMessageMock: vi.fn(),
    setMessagesMock: vi.fn(),
    clearErrorMock: vi.fn(),
  }));

vi.mock('@ai-sdk/react', () => ({
  useChat: vi.fn(() => ({
    messages: [],
    status: 'ready',
    error: undefined,
    sendMessage: sendMessageMock,
    stop: stopMock,
    setMessages: setMessagesMock,
    clearError: clearErrorMock,
  })),
}));

vi.mock('expo/fetch', () => ({
  fetch: vi.fn(),
}));

vi.mock('@/lib/api-client', () => ({
  BASE_URL: 'https://api.example.test',
}));

vi.mock('@/lib/storage', () => ({
  storage: {
    getString: () => undefined,
    set: vi.fn(),
    remove: vi.fn(),
    getAllKeys: () => [],
  },
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: 'jwt-123' } },
      }),
    },
  },
}));

import { useMerchantAgentChat } from './useMerchantAgentChat';

function TestHarness({
  merchantId,
  userId,
  onReady,
}: {
  merchantId: string;
  userId: string;
  onReady?: (api: ReturnType<typeof useMerchantAgentChat>) => void;
}) {
  const api = useMerchantAgentChat({
    merchantId,
    userId,
    scopeKey: `${merchantId}:${userId}`,
  });
  onReady?.(api);
  return null;
}

describe('useMerchantAgentChat scope isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('calls stop() cleanly when account/merchant scope unmounts or switches', () => {
    const { rerender, unmount } = render(
      <TestHarness key="m1:u1" merchantId="m1" userId="u1" />
    );
    expect(stopMock).not.toHaveBeenCalled();

    rerender(<TestHarness key="m2:u2" merchantId="m2" userId="u2" />);
    expect(stopMock).toHaveBeenCalledTimes(1);

    unmount();
    expect(stopMock).toHaveBeenCalledTimes(2);
  });

  it('clears SDK error via clearError() when clearing conversation', () => {
    const holder: { api: ReturnType<typeof useMerchantAgentChat> | null } = {
      api: null,
    };
    render(
      <TestHarness
        key="m1:u1"
        merchantId="m1"
        onReady={(api) => {
          holder.api = api;
        }}
        userId="u1"
      />
    );
    expect(holder.api).not.toBeNull();
    holder.api?.clearConversation();
    expect(setMessagesMock).toHaveBeenCalledWith([]);
    expect(clearErrorMock).toHaveBeenCalledTimes(1);
  });
});

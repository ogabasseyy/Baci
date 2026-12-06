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

  it('binds each assistant message only to its originating turn photo', async () => {
    const { resolveOriginatingPhotoForMessage } = await import(
      './useMerchantAgentChat'
    );
    const photo1 = {
      uri: 'file:///photo-1.jpg',
      mediaType: 'image/jpeg',
      dataUrl: 'data:image/jpeg;base64,PHOTO1',
      fileName: 'photo-1.jpg',
    };
    const photo2 = {
      uri: 'file:///photo-2.png',
      mediaType: 'image/png',
      dataUrl: 'data:image/png;base64,PHOTO2',
      fileName: 'photo-2.png',
    };
    const map = new Map([
      [photo1.dataUrl, photo1],
      [photo2.dataUrl, photo2],
    ]);
    const messages = [
      {
        id: 'u1',
        role: 'user' as const,
        parts: [
          { type: 'text' as const, text: 'List item 1' },
          {
            type: 'file' as const,
            mediaType: photo1.mediaType,
            url: photo1.dataUrl,
          },
        ],
      },
      {
        id: 'a1',
        role: 'assistant' as const,
        parts: [{ type: 'text' as const, text: 'Draft 1' }],
      },
      {
        id: 'u2',
        role: 'user' as const,
        parts: [
          { type: 'text' as const, text: 'List item 2' },
          {
            type: 'file' as const,
            mediaType: photo2.mediaType,
            url: photo2.dataUrl,
          },
        ],
      },
      {
        id: 'a2',
        role: 'assistant' as const,
        parts: [{ type: 'text' as const, text: 'Draft 2' }],
      },
      {
        id: 'u3',
        role: 'user' as const,
        parts: [{ type: 'text' as const, text: 'Show orders' }],
      },
      {
        id: 'a3',
        role: 'assistant' as const,
        parts: [{ type: 'text' as const, text: 'Orders list' }],
      },
    ];

    expect(resolveOriginatingPhotoForMessage(messages, 1, map)).toEqual(photo1);
    expect(resolveOriginatingPhotoForMessage(messages, 3, map)).toEqual(photo2);
    expect(resolveOriginatingPhotoForMessage(messages, 5, map)).toBeNull();
  });

  it('ignores concurrent sendPrompt calls while a request is already in flight or streaming', async () => {
    let resolveFirst!: () => void;
    sendMessageMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveFirst = resolve;
        })
    );

    let api!: ReturnType<typeof useMerchantAgentChat>;
    render(
      <TestHarness
        merchantId="m-1"
        onReady={(next) => {
          api = next;
        }}
        userId="u-1"
      />
    );

    const first = api.sendPrompt('First prompt');
    const second = api.sendPrompt('Quick prompt while busy');
    await second;
    expect(sendMessageMock).toHaveBeenCalledTimes(1);

    resolveFirst();
    await first;
  });
});

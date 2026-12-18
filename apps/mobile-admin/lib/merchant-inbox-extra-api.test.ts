import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiClient = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({ apiClient }));

import {
  fetchInboxPriorConversations,
  fetchInboxRealtimeToken,
  fetchInboxWaitingCount,
  markInboxConversationRead,
} from './merchant-inbox-extra-api';

beforeEach(() => vi.clearAllMocks());

describe('merchant-inbox-extra-api', () => {
  it('posts read state with optional ownershipToken', async () => {
    apiClient.mockResolvedValue({ ok: true });
    await markInboxConversationRead(7, 'proof-1');
    expect(apiClient).toHaveBeenCalledWith(
      '/api/merchant/inbox/conversations/7/read',
      { method: 'POST', body: JSON.stringify({ ownershipToken: 'proof-1' }) }
    );
  });

  it('validates prior conversations response', async () => {
    apiClient.mockResolvedValue({
      conversations: [
        {
          id: 4,
          status: 'resolved',
          unreadCount: 0,
          customerName: 'Dry Cherry',
          lastActivityAt: null,
          lastMessage: null,
        },
      ],
    });
    const chats = await fetchInboxPriorConversations(7);
    expect(chats.map((c) => c.id)).toEqual([4]);
  });

  it('validates waiting count and realtime token responses', async () => {
    apiClient.mockResolvedValueOnce({ count: 5, hasMore: true });
    await expect(fetchInboxWaitingCount()).resolves.toEqual({
      count: 5,
      hasMore: true,
    });

    apiClient.mockResolvedValueOnce({ enabled: false });
    await expect(fetchInboxRealtimeToken()).resolves.toEqual({
      enabled: false,
    });
  });
});

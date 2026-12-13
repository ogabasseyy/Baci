import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  listMerchantInboxMessages,
  sendMerchantInboxReply,
} from './merchant-inbox-client';
import {
  binding,
  conversation,
  message,
  stubFetch,
} from './merchant-inbox-client.test-support';
import {
  getMerchantInboxWaitingCount,
  listContactPriorConversations,
  markMerchantInboxConversationRead,
} from './merchant-inbox-extra-client';
import { issueConversationOwnershipToken } from './merchant-inbox-realtime';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('sparse-page backfill and ownership proof fast paths', () => {
  it('backfills older pages when hidden rows leave fewer than 12 visible messages', async () => {
    const fetchMock = stubFetch((url) => {
      if (!url.pathname.endsWith('/messages')) {
        return { body: conversation(7) };
      }
      if (!url.searchParams.get('before')) {
        // 18 hidden activity rows + 2 visible messages (full 20-row page).
        return {
          body: {
            payload: [
              ...Array.from({ length: 18 }, (_, i) =>
                message(100 + i, { message_type: 2 })
              ),
              message(118, { content: 'Recent 1' }),
              message(119, { content: 'Recent 2' }),
            ],
          },
        };
      }
      // Second page has 3 older visible messages and ends paging.
      return {
        body: {
          payload: [
            message(50, { content: 'Old 1' }),
            message(51, { content: 'Old 2' }),
            message(52, { content: 'Old 3' }),
          ],
        },
      };
    });

    const result = await listMerchantInboxMessages(binding, {
      conversationId: 7,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.messages.map((m) => m.id)).toEqual([50, 51, 52, 118, 119]);
      expect(result.hasOlder).toBe(false);
      expect(result.ownershipToken).toBeTruthy();
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('skips the extra GET hop on reply when ownershipToken is valid and echoes clientMessageId', async () => {
    const fetchMock = stubFetch((_url, init) => {
      const sent = JSON.parse(String(init?.body ?? '{}'));
      expect(sent.echo_id).toBe('client-msg-1234');
      return {
        body: message(901, {
          message_type: 1,
          content: sent.content,
          echo_id: sent.echo_id,
          sender: { type: 'user' },
        }),
      };
    });
    const ownershipToken = issueConversationOwnershipToken(binding, 7);

    const result = await sendMerchantInboxReply(binding, {
      conversationId: 7,
      content: 'On it!',
      clientMessageId: 'client-msg-1234',
      ownershipToken,
    });

    expect(result).toMatchObject({
      ok: true,
      message: {
        id: 901,
        sender: 'store',
        text: 'On it!',
        clientMessageId: 'client-msg-1234',
      },
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('marks a conversation as read with update_last_seen', async () => {
    const fetchMock = stubFetch((url) =>
      url.pathname.endsWith('/update_last_seen')
        ? { body: { id: 7 } }
        : { body: conversation(7) }
    );
    const ownershipToken = issueConversationOwnershipToken(binding, 7);

    await expect(
      markMerchantInboxConversationRead(binding, {
        conversationId: 7,
        ownershipToken,
      })
    ).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/conversations/7/update_last_seen'
    );
  });

  it('lists prior conversations for the same contact within the bound inbox only', async () => {
    stubFetch((url) => {
      if (url.pathname.endsWith('/contacts/55/conversations')) {
        return {
          body: {
            payload: [
              conversation(7, 20), // current chat: excluded
              conversation(4, 20), // earlier chat in same inbox: kept
              conversation(3, 99), // another store's inbox: excluded
            ],
          },
        };
      }
      return {
        body: {
          ...conversation(7, 20),
          meta: { sender: { id: 55, name: 'Dry Cherry' } },
        },
      };
    });

    const result = await listContactPriorConversations(binding, 7);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.conversations.map((c) => c.id)).toEqual([4]);
    }
  });

  it('computes an exact waiting count once the provider reaches an empty page', async () => {
    stubFetch((url) => {
      const status = url.searchParams.get('status');
      const page = Number(url.searchParams.get('page') ?? '1');
      if (page > 1) return { body: { data: { payload: [] } } };
      if (status === 'open') {
        return {
          body: {
            data: {
              payload: [
                {
                  ...conversation(1, 20),
                  status: 'open',
                  last_non_activity_message: message(10, { message_type: 0 }),
                },
                {
                  ...conversation(2, 20),
                  status: 'open',
                  last_non_activity_message: message(11, {
                    message_type: 1,
                    sender: { type: 'user' },
                  }),
                },
              ],
            },
          },
        };
      }
      return {
        body: {
          data: {
            payload: [
              {
                ...conversation(3, 20),
                status: 'pending',
                last_non_activity_message: message(12, { message_type: 0 }),
              },
            ],
          },
        },
      };
    });

    await expect(getMerchantInboxWaitingCount(binding)).resolves.toEqual({
      ok: true,
      count: 2,
      hasMore: false,
    });
  });

  it('reports hasMore from provider paging even when page size is below 25', async () => {
    stubFetch((url) => {
      const status = url.searchParams.get('status');
      const page = Number(url.searchParams.get('page') ?? '1');
      if (status === 'pending') return { body: { data: { payload: [] } } };
      return {
        body: {
          data: {
            payload: Array.from({ length: 10 }, (_, idx) => ({
              ...conversation((page - 1) * 10 + idx + 1, 20),
              status: 'open',
              last_non_activity_message: message(100 + idx, {
                message_type: 0,
              }),
            })),
          },
        },
      };
    });

    await expect(getMerchantInboxWaitingCount(binding)).resolves.toEqual({
      ok: true,
      count: 30,
      hasMore: true,
    });
  });
});

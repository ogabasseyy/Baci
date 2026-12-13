import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxMessage, InboxThreadPage } from '@/schemas/merchant-inbox';

const mocks = vi.hoisted(() => ({
  fetchInboxThread: vi.fn(),
}));

vi.mock('@/lib/merchant-inbox-api', () => ({
  fetchInboxThread: mocks.fetchInboxThread,
}));

import { reconcileUncertainReply } from './inbox-reply-reconcile';

function msg(id: number, overrides: Partial<InboxMessage> = {}): InboxMessage {
  return {
    id,
    sender: 'customer',
    kind: 'text',
    text: `Message ${id}`,
    createdAt: '2026-12-13T12:00:00Z',
    ...overrides,
  };
}

function page(
  messages: InboxMessage[],
  hasOlder: boolean,
  nextBefore: number | null,
  ownershipToken?: string
): InboxThreadPage {
  return {
    conversation: {
      id: 7,
      status: 'open',
      unreadCount: 0,
      customerName: 'Dry Cherry',
      lastActivityAt: '2026-12-13T12:00:00Z',
      lastMessage: null,
    },
    messages,
    hasOlder,
    nextBefore,
    ...(ownershipToken ? { ownershipToken } : {}),
  };
}

const target = {
  clientMessageId: 'cid-1',
  text: 'On its way',
  lastKnownId: 10,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('reconcileUncertainReply', () => {
  it('returns delivered immediately when refreshed messages match clientMessageId or legacy unclaimed reply', async () => {
    const byClientId = await reconcileUncertainReply({
      conversationId: 7,
      target,
      refreshedMessages: [
        msg(14, {
          sender: 'store',
          text: 'On its way',
          clientMessageId: 'cid-1',
        }),
      ],
      cachedThread: undefined,
      deliveredServerIds: new Set(),
    });
    expect(byClientId).toEqual({ status: 'delivered', matchedId: 14 });

    const byLegacy = await reconcileUncertainReply({
      conversationId: 7,
      target,
      refreshedMessages: [
        msg(12, { sender: 'store', text: 'On its way' }),
        msg(15, { sender: 'store', text: 'On its way' }),
      ],
      cachedThread: undefined,
      deliveredServerIds: new Set(['7:12']),
    });
    expect(byLegacy).toEqual({ status: 'delivered', matchedId: 15 });
    expect(mocks.fetchInboxThread).not.toHaveBeenCalled();
  });

  it('keeps paging across empty visible pages and finds an accepted reply on an older page', async () => {
    mocks.fetchInboxThread
      .mockResolvedValueOnce(page([], true, 20, 'tok-2'))
      .mockResolvedValueOnce(
        page(
          [
            msg(12, {
              sender: 'store',
              text: 'On its way',
              clientMessageId: 'cid-1',
            }),
          ],
          true,
          10
        )
      );

    const outcome = await reconcileUncertainReply({
      conversationId: 7,
      target,
      refreshedMessages: [],
      cachedThread: {
        pages: [page([], true, 30)],
        pageParams: [undefined],
      },
      deliveredServerIds: new Set(),
      ownershipToken: 'tok-1',
    });

    expect(outcome).toEqual({ status: 'delivered', matchedId: 12 });
    expect(mocks.fetchInboxThread).toHaveBeenNthCalledWith(1, 7, 30, 'tok-1');
    expect(mocks.fetchInboxThread).toHaveBeenNthCalledWith(2, 7, 20, 'tok-2');
  });

  it('returns incomplete when hasOlder is true without a usable nextBefore cursor', async () => {
    const outcome = await reconcileUncertainReply({
      conversationId: 7,
      target,
      refreshedMessages: [msg(30)],
      cachedThread: {
        pages: [page([msg(30)], true, null)],
        pageParams: [undefined],
      },
      deliveredServerIds: new Set(),
    });

    expect(outcome).toEqual({ status: 'incomplete' });
    expect(mocks.fetchInboxThread).not.toHaveBeenCalled();
  });

  it('returns incomplete when pagination returns a non-advancing cursor', async () => {
    mocks.fetchInboxThread.mockResolvedValueOnce(page([msg(30)], true, 30));

    const outcome = await reconcileUncertainReply({
      conversationId: 7,
      target,
      refreshedMessages: [msg(30)],
      cachedThread: {
        pages: [page([msg(30)], true, 30)],
        pageParams: [undefined],
      },
      deliveredServerIds: new Set(),
    });

    expect(outcome).toEqual({ status: 'incomplete' });
    expect(mocks.fetchInboxThread).toHaveBeenCalledTimes(1);
  });

  it('returns incomplete at the 20-page safety boundary when lastKnownId is still not reached', async () => {
    let next = 500;
    mocks.fetchInboxThread.mockImplementation(async () => {
      next -= 10;
      return page([msg(next)], true, next);
    });

    const outcome = await reconcileUncertainReply({
      conversationId: 7,
      target,
      refreshedMessages: [msg(510)],
      cachedThread: {
        pages: [page([msg(510)], true, 510)],
        pageParams: [undefined],
      },
      deliveredServerIds: new Set(),
    });

    expect(outcome).toEqual({ status: 'incomplete' });
    expect(mocks.fetchInboxThread).toHaveBeenCalledTimes(20);
  });

  it('pages all the way to the start when lastKnownId is 0 before declaring absent', async () => {
    mocks.fetchInboxThread
      .mockResolvedValueOnce(page([msg(15)], true, 15))
      .mockResolvedValueOnce(page([msg(1)], false, null));

    const outcome = await reconcileUncertainReply({
      conversationId: 7,
      target: { ...target, lastKnownId: 0 },
      refreshedMessages: [msg(30)],
      cachedThread: {
        pages: [page([msg(30)], true, 30)],
        pageParams: [undefined],
      },
      deliveredServerIds: new Set(),
    });

    expect(outcome).toEqual({ status: 'absent' });
    expect(mocks.fetchInboxThread).toHaveBeenCalledTimes(2);
  });

  it('returns incomplete when a pagination fetch throws', async () => {
    mocks.fetchInboxThread.mockRejectedValueOnce(new Error('offline'));

    const outcome = await reconcileUncertainReply({
      conversationId: 7,
      target,
      refreshedMessages: [msg(30)],
      cachedThread: {
        pages: [page([msg(30)], true, 30)],
        pageParams: [undefined],
      },
      deliveredServerIds: new Set(),
    });

    expect(outcome).toEqual({ status: 'incomplete' });
  });
});

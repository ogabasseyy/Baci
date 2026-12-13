import { describe, expect, it } from 'vitest';
import type { MerchantInboxMessage } from '@/schemas/merchant-inbox';
import {
  mergeMessage,
  mergeUniqueMessages,
  PENDING_REPLY_TTL_MS,
  reconcilePendingReplies,
} from './merchant-inbox-thread-window';

function msg(id: number): MerchantInboxMessage {
  return {
    id,
    sender: 'customer',
    kind: 'text',
    text: `m${id}`,
    createdAt: new Date(1_800_000_000_000 + id * 1_000).toISOString(),
  };
}

describe('merchant-inbox-thread-window helpers', () => {
  it('merges messages uniquely in chronological order', () => {
    expect(mergeMessage([msg(2)], msg(1)).map((m) => m.id)).toEqual([1, 2]);
    expect(mergeMessage([msg(2)], msg(2)).map((m) => m.id)).toEqual([2]);
    expect(
      mergeUniqueMessages([msg(3), msg(1)], [msg(2), msg(3)]).map((m) => m.id)
    ).toEqual([1, 2, 3]);
  });

  it('drops polled or expired pending replies while retaining active ones', () => {
    const now = 2_000_000;
    const { remaining, forConversation } = reconcilePendingReplies(
      [
        { conversationId: 7, message: msg(10), sentAt: now - 1_000 },
        { conversationId: 7, message: msg(11), sentAt: now - 1_000 },
        {
          conversationId: 7,
          message: msg(12),
          sentAt: now - PENDING_REPLY_TTL_MS - 1,
        },
        { conversationId: 8, message: msg(20), sentAt: now - 1_000 },
      ],
      7,
      [msg(10)],
      now
    );
    expect(remaining.map((r) => r.message.id)).toEqual([11, 20]);
    expect(forConversation.map((m) => m.id)).toEqual([11]);
  });
});

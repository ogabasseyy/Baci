import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadChatAutoReplyHistoryWithStatus } from './chat-auto-reply-history';
import {
  binding,
  conversation,
  message,
  stubFetch,
} from './merchant-inbox-client.test-support';

afterEach(() => vi.unstubAllGlobals());

const bot = { ...binding, botApiAccessToken: 'synthetic-bot-token-bbbb' };
const page = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    message(index + 1, { content: `turn ${index + 1}` })
  );

describe('loadChatAutoReplyHistoryWithStatus', () => {
  it('is complete for a short chat on one page', async () => {
    stubFetch((url) =>
      url.pathname.endsWith('/messages')
        ? { body: { payload: page(3) } }
        : { body: conversation(7) }
    );
    const result = await loadChatAutoReplyHistoryWithStatus(bot, 7, 3);
    expect(result.complete).toBe(true);
    expect(result.turns).toHaveLength(2);
  });

  it('keeps every shopper message on the page, beyond the model turns', async () => {
    stubFetch((url) =>
      url.pathname.endsWith('/messages')
        ? { body: { payload: page(12) } }
        : { body: conversation(7) }
    );
    const result = await loadChatAutoReplyHistoryWithStatus(bot, 7, 99);
    expect(result.complete).toBe(true);
    expect(result.turns).toHaveLength(8);
    expect(result.shopperMessages).toHaveLength(12);
    expect(result.shopperMessages[0]).toBe('turn 1');
  });

  it('is not complete when an older page exists', async () => {
    stubFetch((url) =>
      url.pathname.endsWith('/messages')
        ? { body: { payload: page(20) } }
        : { body: conversation(7) }
    );
    expect(
      (await loadChatAutoReplyHistoryWithStatus(bot, 7, 99)).complete
    ).toBe(false);
  });

  it('is not complete when the chat cannot be read', async () => {
    stubFetch(() => ({ status: 503, body: {} }));
    expect(await loadChatAutoReplyHistoryWithStatus(bot, 7, 1)).toEqual({
      turns: [],
      shopperMessages: [],
      complete: false,
    });
  });
});

describe('bugfix: money past the model turn cut is still seen', () => {
  it('keeps a long shopper message whole', async () => {
    const long = `${'a '.repeat(1100)}I offer 50k`;
    stubFetch((url) =>
      url.pathname.endsWith('/messages')
        ? {
            body: {
              payload: [
                message(1, { content: long }),
                message(2, { content: 'yes' }),
              ],
            },
          }
        : { body: conversation(7) }
    );
    const result = await loadChatAutoReplyHistoryWithStatus(bot, 7, 2);
    expect(result.shopperMessages).toEqual([long]);
    expect(result.complete).toBe(true);
  });
});

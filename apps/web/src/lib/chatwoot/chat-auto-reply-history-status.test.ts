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

  it('is not complete when more turns exist than are kept', async () => {
    stubFetch((url) =>
      url.pathname.endsWith('/messages')
        ? { body: { payload: page(12) } }
        : { body: conversation(7) }
    );
    const result = await loadChatAutoReplyHistoryWithStatus(bot, 7, 99);
    expect(result.complete).toBe(false);
    expect(result.turns).toHaveLength(8);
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
      complete: false,
    });
  });
});

describe('bugfix: a cut-off message is not a full history', () => {
  it('is not complete when a kept turn is longer than what is read', async () => {
    stubFetch((url) =>
      url.pathname.endsWith('/messages')
        ? {
            body: {
              payload: [
                message(1, { content: `${'a '.repeat(1100)}I offer 50k` }),
                message(2, { content: 'yes' }),
              ],
            },
          }
        : { body: conversation(7) }
    );
    expect((await loadChatAutoReplyHistoryWithStatus(bot, 7, 2)).complete).toBe(
      false
    );
  });
});

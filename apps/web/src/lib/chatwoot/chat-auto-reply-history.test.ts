import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isLatestChatMessage,
  loadChatAutoReplyHistory,
} from './chat-auto-reply-history';
import {
  binding,
  conversation,
  message,
  stubFetch,
} from './merchant-inbox-client.test-support';

afterEach(() => vi.unstubAllGlobals());

const bot = { ...binding, botApiAccessToken: 'synthetic-bot-token-bbbb' };

describe('loadChatAutoReplyHistory', () => {
  it('returns earlier turns oldest first, without the message being answered', async () => {
    stubFetch((url) =>
      url.pathname.endsWith('/messages')
        ? {
            body: {
              payload: [
                message(1, { content: 'hi' }),
                message(2, {
                  content: 'hello!',
                  message_type: 1,
                  sender: { type: 'agent_bot' },
                }),
                message(4, {
                  content: 'Staff here, it costs 5',
                  message_type: 1,
                  sender: { type: 'user', name: 'Staff' },
                }),
                message(3, { content: 'price?' }),
              ],
            },
          }
        : { body: conversation(7) }
    );
    expect(await loadChatAutoReplyHistory(bot, 7, 3)).toEqual([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello!' },
    ]);
  });

  it('preserves the product-card context from the assistant’s prior reply', async () => {
    stubFetch((url) =>
      url.pathname.endsWith('/messages')
        ? {
            body: {
              payload: [
                message(1, { content: 'iPhone 13' }),
                message(2, {
                  content: 'iPhone 13',
                  message_type: 1,
                  content_type: 'cards',
                  sender: { type: 'agent_bot' },
                  content_attributes: { items: [{ title: 'iPhone 13' }] },
                }),
              ],
            },
          }
        : { body: conversation(7) }
    );
    expect(await loadChatAutoReplyHistory(bot, 7, 3)).toContainEqual({
      role: 'assistant',
      content: 'iPhone 13\niPhone 13',
      productCard: true,
    });
  });

  it('never presents a staff reply to the model as an assistant turn', async () => {
    stubFetch((url) =>
      url.pathname.endsWith('/messages')
        ? {
            body: {
              payload: [
                message(1, {
                  content: 'Staff wording',
                  message_type: 1,
                  sender: { type: 'user' },
                }),
              ],
            },
          }
        : { body: conversation(7) }
    );
    expect(await loadChatAutoReplyHistory(bot, 7, 9)).toEqual([]);
  });

  it('distinguishes an unavailable history from an empty conversation', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch(() => ({ status: 500 }));
    expect(await loadChatAutoReplyHistory(bot, 7, 3)).toBeNull();
  });
});

describe('isLatestChatMessage', () => {
  const stub = (ids: number[]) =>
    stubFetch((url) =>
      url.pathname.endsWith('/messages')
        ? { body: { payload: ids.map((id) => message(id)) } }
        : { body: conversation(7) }
    );

  it('is true when the answered message is the newest', async () => {
    stub([1, 2, 3]);
    expect(await isLatestChatMessage(bot, 7, 3)).toBe(true);
  });

  it('is false when the customer wrote again meanwhile', async () => {
    stub([1, 2, 3, 4]);
    expect(await isLatestChatMessage(bot, 7, 3)).toBe(false);
  });

  it('ignores the automatic email prompt after the first shopper message', async () => {
    stubFetch((url) =>
      url.pathname.endsWith('/messages')
        ? {
            body: {
              payload: [
                message(3, { content: 'How does Pay Small Small work?' }),
                message(4, {
                  message_type: 3,
                  content: 'Get notified by email',
                }),
              ],
            },
          }
        : { body: conversation(7) }
    );
    expect(await isLatestChatMessage(bot, 7, 3)).toBe(true);
  });

  it('is null when the messages cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stubFetch(() => ({ status: 500 }));
    expect(await isLatestChatMessage(bot, 7, 3)).toBeNull();
  });
});

it('does not replay a name into the catalog after a checkout step leaves the history window', async () => {
  stubFetch((url) =>
    url.pathname.endsWith('/messages')
      ? {
          body: {
            payload: [
              message(1, {
                content: 'Continue checkout',
                message_type: 1,
                sender: { type: 'agent_bot' },
                content_attributes: {
                  ekaette_checkout_step: 'name',
                },
              }),
              message(2, { content: 'Ada Example' }),
              message(3, {
                content: 'Thanks, continue checkout.',
                message_type: 1,
                sender: { type: 'agent_bot' },
              }),
              ...Array.from({ length: 7 }, (_, i) =>
                message(i + 4, { content: 'Phone options' })
              ),
            ],
          },
        }
      : { body: conversation(7) }
  );
  const result = await loadChatAutoReplyHistory(bot, 7, 11);
  expect(result).toHaveLength(8);
  expect(JSON.stringify(result)).not.toContain('Ada Example');
});

it.each([
  1, 3, 10,
])('retains the pending name step, but no earlier fragments, after %i consecutive replies', async (count) => {
  const payload = [
    message(1, {
      content: 'Who will receive it?',
      message_type: 1,
      sender: { type: 'agent_bot' },
      content_attributes: { ekaette_checkout_step: 'name' },
    }),
    ...Array.from({ length: count }, (_, i) =>
      message(i + 2, { content: 'Ada' })
    ),
    message(count + 2, { content: 'Ada Example' }),
  ];
  stubFetch((url) =>
    url.pathname.endsWith('/messages')
      ? { body: { payload } }
      : { body: conversation(7) }
  );
  const history = await loadChatAutoReplyHistory(bot, 7, count + 2);
  expect(history).toEqual([
    { role: 'assistant', content: '', checkoutNameRequested: true },
  ]);
});
it('replaces the pending step with the next assistant response without replaying corrections', async () => {
  const payload = [
    message(1, {
      content: 'Continue checkout',
      message_type: 1,
      sender: { type: 'agent_bot' },
      content_attributes: { ekaette_checkout_step: 'name' },
    }),
    message(2, { content: 'Ada' }),
    message(3, { content: 'Ada Example' }),
    message(4, {
      content: 'Thank you',
      message_type: 1,
      sender: { type: 'agent_bot' },
    }),
    message(5, { content: 'Is the iPhone 11 available?' }),
  ];
  stubFetch((url) =>
    url.pathname.endsWith('/messages')
      ? { body: { payload } }
      : { body: conversation(7) }
  );
  expect(await loadChatAutoReplyHistory(bot, 7, 5)).toEqual([
    { role: 'assistant', content: 'Thank you' },
  ]);
});

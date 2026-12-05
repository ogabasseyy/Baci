import { readShoppingChatReply } from './read-shopping-chat-reply';

const response = (text: string, type = 'text/plain') => ({
  headers: new Headers({ 'Content-Type': type }),
  text: async () => text,
});

it('refuses a declared oversized reply before reading the body', async () => {
  const value = response('Hello');
  value.headers.set('Content-Length', '256001');
  const text = jest.fn(value.text);
  await expect(
    readShoppingChatReply({ ...value, text })
  ).resolves.toMatchObject({
    text: 'I received an incomplete reply. Please try again.',
  });
  expect(text).not.toHaveBeenCalled();
});

it('cancels an oversized stream without materializing it', async () => {
  const reader = {
    read: jest
      .fn()
      .mockResolvedValue({ done: false, value: new Uint8Array(256001) }),
    cancel: jest.fn().mockResolvedValue(undefined),
    releaseLock: jest.fn(),
  };
  const value = {
    ...response('Hello'),
    text: jest.fn(),
    body: { getReader: () => reader },
  };
  await expect(readShoppingChatReply(value)).resolves.toMatchObject({
    text: 'I received an incomplete reply. Please try again.',
  });
  expect(reader.cancel).toHaveBeenCalledTimes(1);
  expect(value.text).not.toHaveBeenCalled();
});

it('decodes a currency symbol split between streamed chunks', async () => {
  const reader = {
    read: jest
      .fn()
      .mockResolvedValueOnce({ done: false, value: Uint8Array.of(0xe2) })
      .mockResolvedValueOnce({
        done: false,
        value: Uint8Array.of(0x82, 0xa6, 0x35),
      })
      .mockResolvedValueOnce({ done: true }),
    cancel: jest.fn().mockResolvedValue(undefined),
    releaseLock: jest.fn(),
  };
  const value = {
    ...response('', 'text/plain'),
    body: { getReader: () => reader },
  };
  await expect(readShoppingChatReply(value)).resolves.toEqual({
    text: '₦5',
    events: [],
  });
  expect(reader.releaseLock).toHaveBeenCalledTimes(1);
});

it('counts UTF-8 bytes when the runtime supplies only a text reader', async () => {
  await expect(
    readShoppingChatReply(response('₦'.repeat(100000), 'text/plain'))
  ).resolves.toMatchObject({
    text: 'I received an incomplete reply. Please try again.',
  });
});

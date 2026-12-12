import { describe, expect, it, jest } from '@jest/globals';
import { readChatResponseText } from '@/components/chat/read-chat-response';

describe('readChatResponseText', () => {
  it('returns response.text for mobile-safe plain text handling', async () => {
    const text = jest
      .fn<() => Promise<string>>()
      .mockResolvedValue('Hello from fallback');

    const result = await readChatResponseText({
      text,
    });

    expect(result).toBe('Hello from fallback');
    expect(text).toHaveBeenCalledTimes(1);
  });

  it('cancels a declared oversized response without reading any bytes', async () => {
    const reader = {
      read: jest.fn<() => Promise<ReadableStreamReadResult<Uint8Array>>>(),
      cancel: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
      releaseLock: jest.fn(),
    };
    const text = jest.fn<() => Promise<string>>();
    const headers = new Headers({ 'Content-Length': '256001' });
    await expect(
      readChatResponseText({ headers, body: { getReader: () => reader }, text })
    ).resolves.toBeNull();
    expect(reader.cancel).toHaveBeenCalledTimes(1);
    expect(reader.releaseLock).toHaveBeenCalledTimes(1);
    expect(reader.read).not.toHaveBeenCalled();
    expect(text).not.toHaveBeenCalled();
  });

  it('caps streamed bytes and releases the lock even when cancellation rejects', async () => {
    const reader = {
      read: jest
        .fn<() => Promise<ReadableStreamReadResult<Uint8Array>>>()
        .mockResolvedValueOnce({ done: false, value: new Uint8Array(200000) })
        .mockResolvedValueOnce({ done: false, value: new Uint8Array(56001) }),
      cancel: jest
        .fn<() => Promise<void>>()
        .mockRejectedValue(new Error('Could not cancel')),
      releaseLock: jest.fn(),
    };
    await expect(
      readChatResponseText({
        body: { getReader: () => reader },
        text: async () => '',
      })
    ).resolves.toBeNull();
    expect(reader.read).toHaveBeenCalledTimes(2);
    expect(reader.cancel).toHaveBeenCalledTimes(1);
    expect(reader.releaseLock).toHaveBeenCalledTimes(1);
  });

  it('uses the UTF-8 byte count for a plain-text fallback', async () => {
    await expect(
      readChatResponseText({ text: async () => 'é'.repeat(128000) })
    ).resolves.toHaveLength(128000);
    await expect(
      readChatResponseText({ text: async () => 'é'.repeat(128001) })
    ).resolves.toBeNull();
  });

  it('releases the reader if a read fails', async () => {
    const reader = {
      read: jest
        .fn<() => Promise<ReadableStreamReadResult<Uint8Array>>>()
        .mockRejectedValue(new Error('Connection closed')),
      cancel: jest.fn<() => Promise<void>>(),
      releaseLock: jest.fn(),
    };
    await expect(
      readChatResponseText({
        body: { getReader: () => reader },
        text: async () => '',
      })
    ).rejects.toThrow('Connection closed');
    expect(reader.releaseLock).toHaveBeenCalledTimes(1);
  });
});

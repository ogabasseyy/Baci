import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeJumiaCreateReadOnce } from './jumia-create-read-once';
import {
  feedUrl,
  fixture,
  reply,
  token,
  unavailable,
} from './jumia-create-read-once.test-fixtures';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(),
}));

const send = vi.mocked(sendJumiaSingleHttpsAttempt);
const mayStart = () => true;

beforeEach(() => {
  send.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('Jumia create settlement response', () => {
  it.each([
    [
      'partial status',
      () => reply(feedUrl, '{"sensitive":"not allowed"}', { status: 206 }),
      { status: 206 },
    ],
    [
      'non-200 body',
      () => reply(feedUrl, '{"sensitive":"not allowed"}', { status: 429 }),
      { status: 429 },
    ],
    [
      'redirect',
      () =>
        reply(feedUrl, '{}', {
          status: 302,
          headers: { location: 'https://example.test' },
        }),
      { status: 302 },
    ],
    [
      'unexpected response URL',
      () => reply('https://example.test', '{}'),
      { status: 0 },
    ],
    [
      'content range',
      () =>
        reply(feedUrl, '{}', { headers: { 'content-range': 'bytes 0-1/2' } }),
      { hasContentRange: true },
    ],
    [
      'compressed body',
      () => reply(feedUrl, '{}', { headers: { 'content-encoding': 'gzip' } }),
    ],
    [
      'declared length mismatch',
      () => reply(feedUrl, '{}', { headers: { 'content-length': '5' } }),
    ],
    [
      'ambiguous length',
      () => reply(feedUrl, '{}', { headers: { 'content-length': '2, 2' } }),
    ],
    [
      'oversize declared length',
      () => reply(feedUrl, '{}', { headers: { 'content-length': '1048577' } }),
    ],
    ['oversize stream', () => reply(feedUrl, `"${'x'.repeat(1_048_576)}"`)],
    ['non-UTF-8', () => reply(feedUrl, Uint8Array.of(34, 255, 34))],
    [
      'literal and escaped duplicate key',
      () => reply(feedUrl, '{"nested":{"a":1,"\\u0061":2}}'),
    ],
    ['truncated JSON', () => reply(feedUrl, '{"secret":"sensitive"')],
    ['trailing bytes', () => reply(feedUrl, '{} {}')],
    [
      'excessive depth',
      () => reply(feedUrl, `${'['.repeat(65)}0${']'.repeat(65)}`),
    ],
  ] as const)('does not expose response evidence for %s', async (_name, response, expected?: {
    status?: number;
    hasContentRange?: boolean;
  }) => {
    const { frame, readUntil, credential, signal } = fixture();
    send.mockImplementation(async () => response());
    const read = makeJumiaCreateReadOnce(
      frame,
      readUntil,
      credential,
      mayStart
    );

    expect(await read(frame, signal)).toEqual({
      ...unavailable,
      status: 200,
      ...expected,
    });
    expect(await read(frame, signal)).toEqual(unavailable);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not retry or reveal a thrown HTTPS error', async () => {
    const { frame, readUntil, credential, signal } = fixture();
    send.mockRejectedValueOnce(new Error(`private body and ${token}`));
    const read = makeJumiaCreateReadOnce(
      frame,
      readUntil,
      credential,
      mayStart
    );
    expect(await read(frame, signal)).toEqual(unavailable);
    expect(await read(frame, signal)).toEqual(unavailable);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('accepts a multi-chunk UTF-8 body with exact declared byte length only at EOF', async () => {
    const { frame, readUntil, credential, signal } = fixture();
    const read = makeJumiaCreateReadOnce(
      frame,
      readUntil,
      credential,
      mayStart
    );
    const { promise: reading, resolve: finish } =
      Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>();
    const bytes = new TextEncoder().encode('{"value":"💡"}');
    send.mockImplementation(async (url) =>
      reply(
        url,
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.subarray(0, 12));
            controller.enqueue(bytes.subarray(12));
            finish(controller);
          },
        }),
        { headers: { 'content-length': '16' } }
      )
    );

    const result = read(frame, signal);
    (await reading).close();
    expect(await result).toEqual({
      body: { value: '💡' },
      complete: true,
      hasContentRange: false,
      status: 200,
    });
  });

  it('uses bearer expiry before the later read deadline and drops late headers', async () => {
    vi.useFakeTimers();
    const { frame, readUntil, credential, signal } = fixture();
    credential.expiresAt = Date.now() + 200;
    const { promise, resolve } = Promise.withResolvers<Response>();
    const cancel = vi.fn();
    send.mockReturnValueOnce(promise);

    const read = makeJumiaCreateReadOnce(
      frame,
      readUntil,
      credential,
      mayStart
    );
    const result = read(frame, signal);
    await vi.advanceTimersByTimeAsync(201);
    expect(await result).toEqual(unavailable);
    expect(send.mock.calls[0]?.[1].signal?.aborted).toBe(true);

    resolve(reply(feedUrl, new ReadableStream({ cancel })));
    await vi.advanceTimersByTimeAsync(0);
    expect(cancel).toHaveBeenCalledOnce();
    expect(await read(frame, signal)).toEqual(unavailable);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    'deadline',
    'abort',
  ] as const)('does not accept a valid prefix without EOF: %s', async (stop) => {
    vi.useFakeTimers();
    const { frame, readUntil, credential } = fixture();
    const parent = new AbortController();
    const cancel = vi.fn();
    send.mockImplementation(async (url) =>
      reply(
        url,
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{}'));
          },
          cancel,
        })
      )
    );
    const read = makeJumiaCreateReadOnce(
      frame,
      readUntil,
      credential,
      mayStart
    );
    const result = read(frame, parent.signal);
    await vi.advanceTimersByTimeAsync(0);
    if (stop === 'deadline') await vi.advanceTimersByTimeAsync(10_001);
    else parent.abort(new Error('private abort reason'));

    expect(await result).toEqual(unavailable);
    expect(send.mock.calls[0]?.[1].signal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('fails closed before sending at the deadline or after a caller abort', async () => {
    const { frame, credential, readUntil, signal } = fixture();
    expect(
      await makeJumiaCreateReadOnce(
        frame,
        Date.now(),
        credential,
        mayStart
      )(frame, signal)
    ).toEqual(unavailable);
    expect(
      await makeJumiaCreateReadOnce(
        frame,
        readUntil,
        credential,
        mayStart
      )(frame, AbortSignal.abort())
    ).toEqual(unavailable);
    expect(send).not.toHaveBeenCalled();
  });
});

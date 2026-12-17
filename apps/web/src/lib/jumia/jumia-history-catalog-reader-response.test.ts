import { describe, expect, it, vi } from 'vitest';
import { makeJumiaHistoryCatalogReader } from './jumia-history-catalog-reader';
import {
  binding,
  bytes,
  ports,
  request,
  response,
} from './jumia-history-catalog-reader.test-fixtures';

function stream(parts: string[]) {
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const part = parts.shift();
      if (part === undefined) controller.close();
      else controller.enqueue(bytes(part));
    },
  });
}

describe('Jumia history response boundary', () => {
  it('rejects a disturbed but unlocked stream whose remaining suffix looks complete', async () => {
    const p = ports();
    const { input, consumeDecodedBytes } = request();
    const suffix = JSON.stringify({
      products: [],
      isLastPage: true,
      nextToken: null,
    });
    const disturbed = vi.fn();
    p.send.mockImplementation(async (url) => {
      const reply = response(url, stream(['hidden-prefix', suffix]));
      const partial = reply.body?.getReader();
      const first = await partial?.read();
      partial?.releaseLock();
      disturbed(reply.bodyUsed, reply.body?.locked, first?.value);
      return reply;
    });

    expect(await makeJumiaHistoryCatalogReader(binding(), p)(input)).toEqual({
      kind: 'unavailable',
    });
    expect(disturbed).toHaveBeenCalledExactlyOnceWith(
      true,
      false,
      bytes('hidden-prefix')
    );
    expect(consumeDecodedBytes).not.toHaveBeenCalled();
  });

  it('charges each decoded chunk and returns byte-for-byte data on complete EOF', async () => {
    const p = ports();
    const { input, consumeDecodedBytes } = request(null, 10);
    p.send.mockImplementation(async (url) =>
      response(url, stream(['{"', 'é', '":1}']), {
        headers: { 'content-length': '8' },
      })
    );

    expect(await makeJumiaHistoryCatalogReader(binding(), p)(input)).toEqual({
      kind: 'page',
      bytes: bytes('{"é":1}'),
    });
    expect(consumeDecodedBytes.mock.calls).toEqual([[2], [2], [4]]);
  });

  it('does not retain or return a body after a chunk is denied', async () => {
    const p = ports();
    const { input, consumeDecodedBytes } = request(null, 4);
    const cancel = vi.fn();
    consumeDecodedBytes.mockReturnValueOnce(true).mockReturnValueOnce(false);
    p.send.mockImplementation(async (url) =>
      response(
        url,
        new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(bytes('ab'));
            c.enqueue(bytes('cde'));
            c.enqueue(bytes('ignored'));
          },
          cancel,
        })
      )
    );

    expect(await makeJumiaHistoryCatalogReader(binding(), p)(input)).toEqual({
      kind: 'unavailable',
    });
    expect(consumeDecodedBytes.mock.calls).toEqual([[2], [3]]);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(p.send).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['redirect status', { status: 302 }],
    ['partial status', { status: 206 }],
    ['421 status', { status: 421 }],
    ['429 status', { status: 429 }],
    ['error status', { status: 500 }],
    ['content range', { headers: { 'content-range': 'bytes 0-1/3' } }],
    [
      'unexpected content encoding',
      { headers: { 'content-encoding': 'gzip' } },
    ],
    ['malformed length', { headers: { 'content-length': '2, 2' } }],
    ['oversized length', { headers: { 'content-length': '2000' } }],
    ['short body', { headers: { 'content-length': '3' } }],
    ['body beyond declared length', { headers: { 'content-length': '1' } }],
    ['empty body', {}],
    ['unexpected URI', {}],
    ['redirected', {}],
  ] as const)('rejects %s and never retries', async (problem, init) => {
    const p = ports();
    const { input } = request();
    p.send.mockImplementation(async (url) =>
      response(
        problem === 'unexpected URI' ? `${url}&other=1` : url,
        problem === 'empty body' ? '' : '{}',
        init,
        problem === 'redirected'
      )
    );
    expect(await makeJumiaHistoryCatalogReader(binding(), p)(input)).toEqual({
      kind: 'unavailable',
    });
    expect(input.admitGet).toHaveBeenCalledTimes(1);
    expect(p.reserveQuota).toHaveBeenCalledTimes(1);
    expect(p.send).toHaveBeenCalledTimes(1);
  });

  it('rejects a stream error after metering already-read bytes', async () => {
    const p = ports();
    const { input, consumeDecodedBytes } = request();
    p.send.mockImplementation(async (url) => {
      let pulled = false;
      return response(
        url,
        new ReadableStream<Uint8Array>({
          pull(c) {
            if (pulled) c.error(new Error('private response content'));
            else c.enqueue(bytes('{"'));
            pulled = true;
          },
        })
      );
    });

    expect(await makeJumiaHistoryCatalogReader(binding(), p)(input)).toEqual({
      kind: 'unavailable',
    });
    expect(consumeDecodedBytes).toHaveBeenCalledExactlyOnceWith(2);
    expect(p.send).toHaveBeenCalledTimes(1);
  });

  it('settles caller cancellation without a transport acknowledgement and discards the late body', async () => {
    const p = ports();
    const { input, controller, consumeDecodedBytes } = request();
    const sent = Promise.withResolvers<void>();
    const late = Promise.withResolvers<Response>();
    p.send.mockImplementation(() => {
      sent.resolve();
      return late.promise;
    });
    const reading = makeJumiaHistoryCatalogReader(binding(), p)(input);
    await sent.promise;
    controller.abort();
    expect(await reading).toEqual({ kind: 'unavailable' });

    const cancel = vi.fn();
    const url = p.send.mock.calls[0]?.[0] ?? '';
    late.resolve(response(url, new ReadableStream<Uint8Array>({ cancel })));
    await late.promise;
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(consumeDecodedBytes).not.toHaveBeenCalled();
  });

  it('does not accept a late 200 response when the transport ignores the deadline timer', async () => {
    vi.useFakeTimers();
    try {
      const p = ports();
      const { input, consumeDecodedBytes } = request();
      input.deadline = Date.now() + 100;
      p.send.mockImplementation(async (url) => {
        vi.setSystemTime(input.deadline);
        return response(url);
      });
      expect(await makeJumiaHistoryCatalogReader(binding(), p)(input)).toEqual({
        kind: 'unavailable',
      });
      expect(p.send).toHaveBeenCalledTimes(1);
      expect(consumeDecodedBytes).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

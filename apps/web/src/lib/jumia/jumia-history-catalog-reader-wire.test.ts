import { describe, expect, it, vi } from 'vitest';
import { makeJumiaHistoryCatalogReader } from './jumia-history-catalog-reader';
import {
  binding,
  credential,
  ports,
  request,
  response,
} from './jumia-history-catalog-reader.test-fixtures';

const unavailable = { kind: 'unavailable' };

describe('Jumia history physical GET admission', () => {
  it.each([
    'handoff',
    'bearer',
    'caller deadline',
  ] as const)('does not physically send after the %s expires during transport preparation', async (fence) => {
    vi.useFakeTimers();
    try {
      const { input } = request();
      const p = ports();
      const start = Date.now();
      if (fence === 'bearer') {
        p.readCredential.mockResolvedValue({
          ...credential(),
          expiresAt: start + 60,
        });
      } else if (fence === 'caller deadline') {
        input.deadline = start + 60;
      }
      const prepared = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const sent = vi.fn();
      const sawAbort = vi.fn();
      const reader = makeJumiaHistoryCatalogReader(binding(), {
        ...p,
        async sendOnce({ signal, admitWire }) {
          prepared.resolve();
          await release.promise;
          sawAbort(signal.aborted);
          const get = admitWire();
          if (!get) throw new Error('wire denied');
          sent();
          return response(get.url);
        },
      });

      const result = reader(input);
      await prepared.promise;
      // Change the wall clock without delivering a single timer callback.
      vi.setSystemTime(start + (fence === 'handoff' ? 251 : 60));
      release.resolve();
      const read = await result;

      expect(sawAbort).toHaveBeenCalledExactlyOnceWith(false);
      expect(sent).not.toHaveBeenCalled();
      expect(read).toEqual(unavailable);
      expect(p.consume).not.toHaveBeenCalled();
      expect(input.admitGet).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not accept or meter a response returned without wire admission', async () => {
    const { input, consumeDecodedBytes } = request();
    const cancel = vi.fn();
    const { shopId, sellerSku } = input.query;
    const query = new URLSearchParams({ shopId, sellerSku });
    const read = makeJumiaHistoryCatalogReader(binding(), {
      ...ports(),
      async sendOnce() {
        return response(
          `https://vendor-api.jumia.com/catalog/products?${query}`,
          new ReadableStream<Uint8Array>(
            {
              start(c) {
                c.enqueue(new TextEncoder().encode('{}'));
              },
              pull(c) {
                c.close();
              },
              cancel,
            },
            { highWaterMark: 0 }
          )
        );
      },
    });

    expect(await read(input)).toEqual(unavailable);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(input.admitGet).not.toHaveBeenCalled();
    expect(consumeDecodedBytes).not.toHaveBeenCalled();
  });

  it('admits only one physical attempt even if the transport asks again', async () => {
    const { input } = request();
    const p = ports();
    const sent = vi.fn();
    const read = makeJumiaHistoryCatalogReader(binding(), {
      ...p,
      async sendOnce({ admitWire }) {
        const get = admitWire();
        if (!get) throw new Error('wire denied');
        sent();
        if (admitWire()) sent();
        return response(get.url);
      },
    });

    expect(await read(input)).toMatchObject({ kind: 'page' });
    expect(sent).toHaveBeenCalledTimes(1);
    expect(p.consume).toHaveBeenCalledTimes(1);
    expect(input.admitGet).toHaveBeenCalledTimes(1);
  });

  it('allows an admitted response after the quota handoff but within the read deadline', async () => {
    vi.useFakeTimers();
    try {
      const p = ports();
      const sent = Promise.withResolvers<void>();
      const finish = Promise.withResolvers<void>();
      p.send.mockImplementation(async (url) => {
        sent.resolve();
        await finish.promise;
        return response(url);
      });
      const read = makeJumiaHistoryCatalogReader(binding(), p)(request().input);
      await sent.promise;
      await vi.advanceTimersByTimeAsync(251);
      finish.resolve();

      expect(await read).toMatchObject({ kind: 'page' });
      expect(p.send).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

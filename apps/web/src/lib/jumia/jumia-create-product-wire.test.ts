import { describe, expect, it, vi } from 'vitest';
import {
  prepareJumiaCreateWireBody,
  readJumiaCreateWireReceipt,
} from './jumia-create-product-wire';

const url = 'https://vendor-api-staging.jumia.com/feeds/products/create';
const feedId = '12345678-1111-4111-8111-123456789abc';
const body = JSON.stringify({ feedId });
const unknown = { kind: 'unknown' };
const headers = { 'content-type': 'application/json' };

function response(value: BodyInit, extraHeaders: Record<string, string> = {}) {
  return new Response(value, {
    status: 201,
    headers: { ...headers, ...extraHeaders },
  });
}

function read(value: Response, signal = new AbortController().signal) {
  return readJumiaCreateWireReceipt(value, url, signal);
}

it('does not prepare a Nigerian create body when the client and local price both say USD', () => {
  const target = {
    shopId: 'abcdef12-3333-4333-8333-123456789abc',
    businessClientCode: 'NG-RETAIL',
    localCurrency: 'USD',
    categoryCode: 34,
  } as unknown as Parameters<typeof prepareJumiaCreateWireBody>[1];
  expect(
    prepareJumiaCreateWireBody(
      [
        {
          name: { value: 'Test' },
          description: { value: 'Test' },
          parentSku: 'TEST',
          sellerSku: 'TEST',
          variation: 'Default',
          brand: { code: 1, name: 'Test' },
          category: { code: 34, name: 'Test' },
          images: [
            { url: 'https://synthetic.example/image.png', primary: true },
          ],
          price: { currency: 'USD', value: 10 },
          businessClients: [
            {
              businessClientCode: 'NG-RETAIL',
              price: { currency: 'USD', value: 10 },
            },
          ],
          stock: 1,
          attributes: [],
        },
      ],
      target
    )
  ).toBeNull();
});

describe('Jumia create response boundary', () => {
  it('accepts bounded exact receipt bytes only after EOF', async () => {
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(value) {
        controller = value;
        value.enqueue(new TextEncoder().encode(body));
      },
    });
    const settled = vi.fn();
    const result = read(response(stream)).then(settled);
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();
    controller?.close();
    await result;
    expect(settled).toHaveBeenCalledExactlyOnceWith({
      kind: 'receipt',
      feedId,
    });
  });

  it('cancels on abort even when the body stalls after valid-looking bytes', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(body));
      },
      cancel,
    });
    const abort = new AbortController();
    const result = read(response(stream), abort.signal);
    abort.abort();
    expect(await result).toEqual(unknown);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('cannot obtain a receipt from an already locked body', async () => {
    const value = response(body);
    const reader = value.body?.getReader();
    try {
      expect(await read(value)).toEqual(unknown);
    } finally {
      reader?.releaseLock();
    }
  });

  it.each([
    ['oversized body', response(`${body}${' '.repeat(1024)}`)],
    ['range', response(body, { 'content-range': 'bytes 0-10/20' })],
    ['encoded body', response(body, { 'content-encoding': 'gzip' })],
    [
      'incomplete declared body',
      response(body, { 'content-length': String(body.length + 1) }),
    ],
    ['oversized declared body', response(body, { 'content-length': '65536' })],
    ['ambiguous length', response(body, { 'content-length': '50, 50' })],
    [
      'duplicate feed ID',
      response(`{"feedId":"${feedId}","feedId":"${feedId}"}`),
    ],
    ['malformed UTF-8', response(Uint8Array.of(0xff, 0xfe))],
  ])('holds %s', async (_, value) => {
    expect(await read(value)).toEqual(unknown);
  });
});

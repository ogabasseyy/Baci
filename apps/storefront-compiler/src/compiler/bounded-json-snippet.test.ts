import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildBoundedCatalogJsonSnippet } from './bounded-json-snippet';

function createBoundedReader() {
  const ctx: Record<string, unknown> = {
    ReadableStream,
    TextDecoder,
    TextEncoder,
    Uint8Array,
    Number,
    JSON,
  };
  vm.runInNewContext(
    `${buildBoundedCatalogJsonSnippet()}\nglobalThis.read = readBoundedCatalogJson;`,
    ctx
  );
  return ctx.read as (res: Response, maxBytes: number) => Promise<unknown>;
}

describe('bounded-json-snippet', () => {
  it('parses bounded JSON responses and returns null when Content-Length or streamed bytes exceed maxBytes', async () => {
    const read = createBoundedReader();
    await expect(
      read(new Response(JSON.stringify({ ok: true })), 1024)
    ).resolves.toEqual({ ok: true });

    await expect(
      read(
        new Response('{"big":"payload"}', {
          headers: { 'content-length': '999999' },
        }),
        64
      )
    ).resolves.toBeNull();

    await expect(
      read(new Response(JSON.stringify({ data: 'x'.repeat(200) })), 32)
    ).resolves.toBeNull();
  });

  it('ignores throwing Symbol.hasInstance hooks installed during an overlapping streamed catalog read', async () => {
    const read = createBoundedReader();
    let emitChunk!: (chunk: Uint8Array) => void;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        emitChunk = (chunk) => {
          controller.enqueue(chunk);
          controller.close();
        };
      },
    });
    const prevStreamHasInst = Object.getOwnPropertyDescriptor(
      ReadableStream,
      Symbol.hasInstance
    );
    const prevUint8HasInst = Object.getOwnPropertyDescriptor(
      Uint8Array,
      Symbol.hasInstance
    );
    try {
      const pending = read(new Response(stream), 1024);
      Object.defineProperty(ReadableStream, Symbol.hasInstance, {
        configurable: true,
        value: () => {
          throw new Error('forged ReadableStream Symbol.hasInstance');
        },
      });
      Object.defineProperty(Uint8Array, Symbol.hasInstance, {
        configurable: true,
        value: () => {
          throw new Error('forged Uint8Array Symbol.hasInstance');
        },
      });
      emitChunk(new TextEncoder().encode('{"overlap":"ok"}'));
      await expect(pending).resolves.toEqual({ overlap: 'ok' });
    } finally {
      if (prevStreamHasInst) {
        Object.defineProperty(
          ReadableStream,
          Symbol.hasInstance,
          prevStreamHasInst
        );
      } else {
        Reflect.deleteProperty(ReadableStream, Symbol.hasInstance);
      }
      if (prevUint8HasInst) {
        Object.defineProperty(Uint8Array, Symbol.hasInstance, prevUint8HasInst);
      } else {
        Reflect.deleteProperty(Uint8Array, Symbol.hasInstance);
      }
    }
  });
});

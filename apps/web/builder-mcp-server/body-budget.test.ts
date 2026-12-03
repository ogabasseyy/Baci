// @vitest-environment node
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MCP_REQUEST_BYTES,
  EXPERIENCE_CHUNK_REQUEST_BYTES,
  EXPERIENCE_SOURCE_REQUEST_BYTES,
  resolveStreamingPrefixCap,
} from './body-budget';
import { createBuilderMcpHttpHandler } from './http';

describe('builder-mcp streaming prefix body budget', () => {
  it('enforces 64 KiB cap on non-upload tools during streaming while accepting reversed-key uploads without nested string spoofing', async () => {
    expect(
      resolveStreamingPrefixCap(
        '{"jsonrpc":"2.0","method":"tools/list","params":{}}'
      )
    ).toBe(DEFAULT_MCP_REQUEST_BYTES);
    expect(
      resolveStreamingPrefixCap(
        '{"jsonrpc":"2.0","method":"tools/call","params":{"name":"list_storefronts","arguments":{}}}'
      )
    ).toBe(DEFAULT_MCP_REQUEST_BYTES);
    expect(
      resolveStreamingPrefixCap(
        '{"jsonrpc":"2.0","method":"tools/call","params":{"name":"write_experience_chunk","arguments":{}}}'
      )
    ).toBe(EXPERIENCE_CHUNK_REQUEST_BYTES);
    expect(
      resolveStreamingPrefixCap(
        '{"jsonrpc":"2.0","params":{"arguments":{"note":"\\"method\\":\\"tools/list\\",\\"name\\":\\"list_storefronts\\""}'
      )
    ).toBe(EXPERIENCE_SOURCE_REQUEST_BYTES);
    expect(
      resolveStreamingPrefixCap(
        `{"jsonrpc":"2.0","id":"${'x'.repeat(5000)}","params":{}}`
      )
    ).toBe(DEFAULT_MCP_REQUEST_BYTES);

    let chunkEnteredCount = 0;
    let releaseChunks!: () => void;
    const chunkGate = new Promise<void>((resolve) => {
      releaseChunks = resolve;
    });
    let bothChunksEntered!: () => void;
    const bothChunksReady = new Promise<void>((resolve) => {
      bothChunksEntered = resolve;
    });

    const handler = createBuilderMcpHttpHandler({
      experience: { enabled: true },
      executeBuilderTool: vi.fn(async (tok, name) => {
        if (name === 'write_experience_chunk') {
          if (tok === 'valid.outer.token') {
            chunkEnteredCount += 1;
            if (chunkEnteredCount === 2) bothChunksEntered();
            await chunkGate;
          }
          return { status: 'ok', value: { acceptedBytes: 70000 } };
        }
        return {
          status: 'ok',
          value: {
            uploadId: '22222222-2222-4222-8222-222222222222',
            acceptedBytes: 0,
          },
        };
      }),
      verifyAccessToken: vi.fn(),
    });
    const server = createServer((req, res) => {
      void handler.handle(req, res);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('fixture');
    const largeSource = `export default function App() { return <main>${'z'.repeat(90_000)}</main>; }`;
    const digest = createHash('sha256').update(largeSource).digest('hex');
    try {
      const reversedRes = await fetch(
        `http://127.0.0.1:${address.port}/builder/mcp`,
        {
          method: 'POST',
          headers: {
            authorization: 'Bearer valid.outer.token',
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({
            params: {
              arguments: {
                storefrontId: '11111111-1111-4111-8111-111111111111',
                manifest: {
                  format: 'baci.experience/v2',
                  runtime: 'react-browser-sandbox/v1',
                  sdkVersion: 'commerce-bridge/v1',
                  entry: 'App.tsx',
                  files: [{ path: 'App.tsx', content: largeSource }],
                  packages: [],
                  routes: [{ path: '/', view: 'home' }],
                  assets: [],
                  capabilities: ['catalog.read'],
                },
                files: {
                  files: [
                    {
                      path: 'App.tsx',
                      bytes: Buffer.byteLength(largeSource),
                      digest,
                    },
                  ],
                },
              },
              name: 'begin_experience_upload',
            },
            method: 'tools/call',
            jsonrpc: '2.0',
            id: 21,
          }),
        }
      );
      expect(reversedRes.status).toBe(200);

      // Two concurrent write_experience_chunk uploads on the same token succeed; 3rd is capped at 429 while another token still succeeds
      const chunkBytes = Buffer.from('x'.repeat(24_000), 'utf8');
      const chunkBase64 = chunkBytes.toString('base64');
      const chunkDigest = createHash('sha256').update(chunkBytes).digest('hex');
      const makeChunkReq = (index: number, bearer = 'valid.outer.token') =>
        fetch(`http://127.0.0.1:${address.port}/builder/mcp`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${bearer}`,
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: `${JSON.stringify({
            jsonrpc: '2.0',
            id: 30 + index,
            method: 'tools/call',
            params: {
              name: 'write_experience_chunk',
              arguments: {
                storefrontId: '11111111-1111-4111-8111-111111111111',
                uploadId: '22222222-2222-4222-8222-222222222222',
                path: `chunk-${index}.tsx`,
                offset: 0,
                bytesBase64: chunkBase64,
                chunkDigest,
              },
            },
          })}${' '.repeat(40_000)}`,
        });
      const c1 = makeChunkReq(0);
      const c2 = makeChunkReq(1);
      await bothChunksReady;
      const [thirdSameToken, otherMerchant] = await Promise.all([
        makeChunkReq(2, 'valid.outer.token'),
        makeChunkReq(3, 'second.merchant.token'),
      ]);
      expect(thirdSameToken.status).toBe(429);
      expect(otherMerchant.status).toBe(200);
      releaseChunks();
      const [r1, r2] = await Promise.all([c1, c2]);
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
    } finally {
      await handler.close();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

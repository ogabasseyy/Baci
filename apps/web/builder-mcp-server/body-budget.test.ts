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

    const handler = createBuilderMcpHttpHandler({
      experience: { enabled: true },
      executeBuilderTool: vi.fn(async () => ({
        status: 'ok',
        value: {
          uploadId: '22222222-2222-4222-8222-222222222222',
          acceptedBytes: 0,
        },
      })),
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
    } finally {
      await handler.close();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

import { Buffer } from 'node:buffer';
import { once } from 'node:events';
import {
  createServer,
  type IncomingMessage,
  request as loopbackRequest,
  type RequestListener,
  type RequestOptions,
} from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

const { requestBoundary } = vi.hoisted(() => ({ requestBoundary: vi.fn() }));
vi.mock('node:https', () => ({ request: requestBoundary }));

let server: ReturnType<typeof createServer> | undefined;

async function listen(listener: RequestListener) {
  server = createServer(listener);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test port');
  return `https://127.0.0.1:${address.port}`;
}

function requestInit(signal = new AbortController().signal): RequestInit {
  return { method: 'GET', redirect: 'error', signal };
}

describe('single HTTPS request transport', () => {
  beforeEach(() => {
    requestBoundary.mockReset();
    // Keep the real Node HTTP/1 request and stream lifecycle. Swap only TLS
    // for a loopback HTTP socket in these offline synthetic tests.
    requestBoundary.mockImplementation(
      (
        url: URL,
        options: RequestOptions,
        onResponse: (message: IncomingMessage) => void
      ) => {
        if (url.hostname !== '127.0.0.1' || !url.port) {
          throw new Error('Synthetic transport accepts only loopback');
        }
        const loopback = new URL(url);
        loopback.protocol = 'http:';
        return loopbackRequest(loopback, options, onResponse);
      }
    );
  });

  afterEach(async () => {
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = undefined;
  });

  it('returns the first HTTP 421 and sends one physical request', async () => {
    const seen: string[] = [];
    const origin = await listen((request, response) => {
      seen.push(`${request.method} ${request.url}`);
      response.writeHead(seen.length === 1 ? 421 : 200, {
        'Content-Type': 'text/plain',
      });
      response.end('synthetic');
    });

    const response = await sendJumiaSingleHttpsAttempt(
      `${origin}/shops`,
      requestInit()
    );

    expect(response.status).toBe(421);
    expect(response.url).toBe(`${origin}/shops`);
    expect(response.headers.get('content-type')).toBe('text/plain');
    await expect(response.text()).resolves.toBe('synthetic');
    expect(seen).toEqual(['GET /shops']);
    expect(requestBoundary).toHaveBeenCalledExactlyOnceWith(
      new URL(`${origin}/shops`),
      expect.objectContaining({ agent: false, rejectUnauthorized: true }),
      expect.any(Function)
    );
  });

  it('does not follow a replayable redirect', async () => {
    const seen: string[] = [];
    const origin = await listen((request, response) => {
      seen.push(request.url ?? '');
      response.writeHead(307, { Location: '/redirected' });
      response.end();
    });

    const response = await sendJumiaSingleHttpsAttempt(
      `${origin}/shops`,
      requestInit()
    );

    expect(response.status).toBe(307);
    await response.body?.cancel();
    expect(seen).toEqual(['/shops']);
  });

  it('sends exact UTF-8 POST bytes and supports a bodyless 204 response', async () => {
    const body = '{"p_example":"synthetic-é"}';
    const seen: unknown[] = [];
    const origin = await listen((request, response) => {
      request.setEncoding('utf8');
      let data = '';
      request.on('data', (chunk) => {
        data += chunk;
      });
      request.once('end', () => {
        seen.push({
          method: request.method,
          url: request.url,
          length: request.headers['content-length'],
          type: request.headers['content-type'],
          body: data,
        });
        response.writeHead(204).end();
      });
    });

    const response = await sendJumiaSingleHttpsAttempt(
      `${origin}/rest/v1/rpc/synthetic`,
      {
        ...requestInit(),
        method: 'POST',
        headers: new Headers({ 'Content-Type': 'application/json' }),
        body,
      }
    );

    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
    expect(seen).toEqual([
      {
        method: 'POST',
        url: '/rest/v1/rpc/synthetic',
        length: String(Buffer.byteLength(body)),
        type: 'application/json',
        body,
      },
    ]);
  });

  it('streams before EOF and errors the response body on cancellation', async () => {
    const origin = await listen((_request, response) => {
      response.writeHead(200);
      response.write('first');
    });
    const controller = new AbortController();
    const response = await sendJumiaSingleHttpsAttempt(
      `${origin}/shops`,
      requestInit(controller.signal)
    );
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Missing test stream');
    const chunk = await reader.read();

    expect(new TextDecoder().decode(chunk.value)).toBe('first');
    const pending = reader.read();
    controller.abort();
    await expect(pending).rejects.toThrow();
  });

  it('rejects an aborted signal, non-TLS URL, overridden host, and unbounded POST before a socket', async () => {
    const origin = 'https://127.0.0.1:1';
    const aborted = new AbortController();
    aborted.abort();

    for (const [url, init] of [
      [origin, requestInit(aborted.signal)],
      ['http://127.0.0.1:1/', requestInit()],
      [
        `${origin}/shops`,
        { ...requestInit(), headers: { host: 'elsewhere.invalid' } },
      ],
      [
        `${origin}/rpc`,
        { ...requestInit(), method: 'POST', body: 'é'.repeat(262_145) },
      ],
    ] as const) {
      await expect(sendJumiaSingleHttpsAttempt(url, init)).rejects.toThrow();
    }
    expect(requestBoundary).not.toHaveBeenCalled();
  });
});

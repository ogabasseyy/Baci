import 'server-only';
import { Buffer } from 'node:buffer';
import type { IncomingMessage } from 'node:http';
import { request } from 'node:https';
import { Readable } from 'node:stream';

const MAX_POST_BODY_BYTES = 512 * 1024;
const WIRE_HEADERS = new Set([
  'connection',
  'content-length',
  'expect',
  'host',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

class SingleAttemptResponse extends Response {
  constructor(
    private readonly requestUrl: string,
    body: ReadableStream<Uint8Array> | null,
    status: number,
    headers: Headers
  ) {
    super(body, { status, headers });
  }

  override get url() {
    return this.requestUrl;
  }
}

function streamResponse(url: URL, message: IncomingMessage): Response {
  const status = message.statusCode ?? 0;
  if (status < 200 || status > 599) throw new Error('Invalid HTTPS status');
  const headers = new Headers();
  for (const [key, value] of Object.entries(message.headers)) {
    if (typeof value === 'string') headers.set(key, value);
    else for (const item of value ?? []) headers.append(key, item);
  }

  if (status === 204 || status === 205 || status === 304) {
    message.destroy();
    return new SingleAttemptResponse(url.href, null, status, headers);
  }
  const stream = Readable.toWeb(message, {
    strategy: {
      highWaterMark: message.readableHighWaterMark,
      size: (chunk: Uint8Array) => chunk.byteLength,
    },
  }) as ReadableStream<Uint8Array>;
  return new SingleAttemptResponse(url.href, stream, status, headers);
}

/**
 * One direct HTTP/1 TLS request. Callers own the exact URL and operation
 * authorization and must bound response consumption. Unlike fetch, this
 * client cannot replay 421s, follow redirects, or use a global proxy agent.
 */
export function sendJumiaSingleHttpsAttempt(
  url: string,
  { method, redirect, signal, headers, body }: RequestInit
): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    const target = new URL(url);
    if (
      target.protocol !== 'https:' ||
      target.href !== url ||
      target.username ||
      target.password ||
      target.hash ||
      redirect !== 'error' ||
      !(signal instanceof AbortSignal) ||
      signal.aborted ||
      (method !== 'GET' && method !== 'POST') ||
      (method === 'GET' ? body != null : typeof body !== 'string')
    ) {
      throw new Error('Invalid single HTTPS request');
    }
    const values = new Headers(headers);
    for (const key of values.keys()) {
      if (WIRE_HEADERS.has(key))
        throw new Error('Invalid HTTPS request header');
    }
    values.set('accept-encoding', 'identity');
    const postBody = typeof body === 'string' ? body : undefined;
    if (postBody !== undefined) {
      const bytes = Buffer.byteLength(postBody);
      if (bytes > MAX_POST_BODY_BYTES)
        throw new Error('HTTPS request too large');
      values.set('content-length', String(bytes));
    }
    if (signal.aborted) throw new Error('Invalid single HTTPS request');

    const fail = () => reject(new Error('Single HTTPS attempt failed'));
    const outgoing = request(
      target,
      {
        agent: false,
        rejectUnauthorized: true,
        method,
        headers: Object.fromEntries(values),
        signal,
      },
      (message) => {
        try {
          if (signal.aborted) throw new Error('HTTPS request cancelled');
          resolve(streamResponse(target, message));
        } catch {
          message.destroy();
          fail();
        }
      }
    );
    outgoing.once('error', fail);
    outgoing.once('upgrade', (_message, socket) => {
      socket.destroy();
      fail();
    });
    outgoing.end(postBody);
  });
}

import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Env } from './index';
import worker from './index';

const SECRET = 'a'.repeat(48);
const MERCHANT_ID = '11111111-2222-4333-8444-555555555555';

function makeWsToken(payload: Record<string, unknown>, secret = SECRET) {
  const payloadPart = Buffer.from(JSON.stringify(payload)).toString(
    'base64url'
  );
  const sigPart = createHmac('sha256', secret)
    .update(payloadPart)
    .digest('base64url');
  return `${payloadPart}.${sigPart}`;
}

function makeNotifySig(
  timestamp: string,
  rawBody: string,
  secret = SECRET
): string {
  return createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
}

function makeEnv(
  overrides: {
    secret?: string;
    fetchImpl?: ReturnType<typeof vi.fn>;
    broadcastImpl?: ReturnType<typeof vi.fn>;
  } = {}
) {
  const stubFetch =
    overrides.fetchImpl ?? vi.fn(async () => new Response('upgraded'));
  const broadcastWakeup =
    overrides.broadcastImpl ?? vi.fn(async () => ({ delivered: 2 }));
  const getByName = vi.fn(() => ({
    fetch: stubFetch,
    broadcastWakeup,
  }));
  const env = {
    INBOX_HUB: { getByName },
    ...(overrides.secret !== undefined
      ? { INBOX_REALTIME_SECRET: overrides.secret }
      : { INBOX_REALTIME_SECRET: SECRET }),
  } as unknown as Env;
  return { env, getByName, stubFetch, broadcastWakeup };
}

describe('cloudflare-inbox-realtime-worker fetch handler', () => {
  it('serves GET /health with no-store even when secret is unconfigured', async () => {
    const { env } = makeEnv({ secret: '' });
    const res = await worker.fetch(
      new Request('https://rt.example.test/health'),
      env
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    await expect(res.json()).resolves.toEqual({ ok: true });
  });

  it('returns 503 when INBOX_REALTIME_SECRET is missing', async () => {
    const { env } = makeEnv({ secret: '   ' });
    const res = await worker.fetch(
      new Request('https://rt.example.test/notify', { method: 'POST' }),
      env
    );
    expect(res.status).toBe(503);
  });

  it('returns 404 for unknown routes or unsupported methods', async () => {
    const { env } = makeEnv();
    const res1 = await worker.fetch(
      new Request('https://rt.example.test/unknown'),
      env
    );
    const res2 = await worker.fetch(
      new Request('https://rt.example.test/notify', { method: 'GET' }),
      env
    );
    expect(res1.status).toBe(404);
    expect(res2.status).toBe(404);
  });

  it('enforces Upgrade header and token verification on GET /ws and routes to merchant hub', async () => {
    const { env, getByName, stubFetch } = makeEnv();

    const noUpgrade = await worker.fetch(
      new Request('https://rt.example.test/ws?token=abc'),
      env
    );
    expect(noUpgrade.status).toBe(426);

    const badToken = await worker.fetch(
      new Request('https://rt.example.test/ws?token=invalid', {
        headers: { Upgrade: 'websocket' },
      }),
      env
    );
    expect(badToken.status).toBe(401);

    const validToken = makeWsToken({
      aud: 'merchant-inbox-ws',
      mid: MERCHANT_ID.toUpperCase(),
      exp: Math.floor(Date.now() / 1000) + 60,
    });
    const req = new Request(
      `https://rt.example.test/ws?token=${encodeURIComponent(validToken)}`,
      { headers: { Upgrade: 'websocket' } }
    );
    const ok = await worker.fetch(req, env);
    expect(ok.status).toBe(200);
    expect(getByName).toHaveBeenCalledWith(MERCHANT_ID);
    expect(stubFetch).toHaveBeenCalledWith(req);
  });

  it('rejects oversized bodies (>2048 bytes) on POST /notify with 413', async () => {
    const { env, getByName } = makeEnv();
    const hugeBody = 'x'.repeat(2_049);
    const res = await worker.fetch(
      new Request('https://rt.example.test/notify', {
        method: 'POST',
        body: hugeBody,
      }),
      env
    );
    expect(res.status).toBe(413);
    expect(getByName).not.toHaveBeenCalled();
  });

  it('rejects invalid signatures on POST /notify with 401 and forwards valid wakeups to merchant hub', async () => {
    const { env, getByName, broadcastWakeup } = makeEnv();
    const nowSec = String(Math.floor(Date.now() / 1000));
    const rawBody = JSON.stringify({
      merchantId: MERCHANT_ID,
      conversationId: 77,
      kind: 'message',
    });

    const unauth = await worker.fetch(
      new Request('https://rt.example.test/notify', {
        method: 'POST',
        headers: {
          'x-inbox-timestamp': nowSec,
          'x-inbox-signature': 'deadbeef',
        },
        body: rawBody,
      }),
      env
    );
    expect(unauth.status).toBe(401);

    const ok = await worker.fetch(
      new Request('https://rt.example.test/notify', {
        method: 'POST',
        headers: {
          'x-inbox-timestamp': nowSec,
          'x-inbox-signature': makeNotifySig(nowSec, rawBody),
        },
        body: rawBody,
      }),
      env
    );
    expect(ok.status).toBe(200);
    await expect(ok.json()).resolves.toEqual({ ok: true, delivered: 2 });
    expect(getByName).toHaveBeenCalledWith(MERCHANT_ID);
    expect(broadcastWakeup).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'message',
        conversationId: 77,
        at: expect.any(Number),
      })
    );
  });
});

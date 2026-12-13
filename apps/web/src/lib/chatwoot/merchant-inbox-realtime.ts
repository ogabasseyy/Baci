import 'server-only';

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { after } from 'next/server';
import type { MerchantInboxBinding } from './merchant-inbox-config';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const SECRET_MIN_LENGTH = 32;
const WS_TOKEN_TTL_SECONDS = 60;
const OWNERSHIP_TOKEN_TTL_SECONDS = 15 * 60;
const NOTIFY_TIMEOUT_MS = 2_500;
const WS_TOKEN_AUDIENCE = 'merchant-inbox-ws';

export interface MerchantInboxRealtimeConfig {
  origin: string;
  secret: string;
}

export interface MerchantInboxRealtimeToken {
  wsUrl: string;
  token: string;
  expiresAt: string;
}

function normalizeRealtimeOrigin(value: string | undefined): string | null {
  if (!value?.trim() || value.length > 512) return null;
  try {
    const url = new URL(value.trim());
    const loopback = LOOPBACK_HOSTS.has(url.hostname.toLowerCase());
    if (
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
      !url.hostname ||
      url.username ||
      url.password ||
      (url.pathname && url.pathname !== '/') ||
      url.search ||
      url.hash
    ) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

type RealtimeEnv = Record<string, string | undefined>;

export function getMerchantInboxRealtimeConfig(
  env: RealtimeEnv = process.env
): MerchantInboxRealtimeConfig | null {
  const origin = normalizeRealtimeOrigin(env.MERCHANT_INBOX_REALTIME_URL);
  const secret = env.MERCHANT_INBOX_REALTIME_SECRET?.trim() ?? '';
  if (!origin || secret.length < SECRET_MIN_LENGTH) return null;
  return { origin, secret };
}

/** Issues a 60-second HMAC-signed WebSocket ticket for the Cloudflare DO hub. */
export function issueMerchantInboxRealtimeToken(
  merchantId: string,
  env: RealtimeEnv = process.env,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): MerchantInboxRealtimeToken | null {
  const config = getMerchantInboxRealtimeConfig(env);
  if (!config) return null;

  const exp = nowSeconds + WS_TOKEN_TTL_SECONDS;
  const payload = Buffer.from(
    JSON.stringify({
      aud: WS_TOKEN_AUDIENCE,
      mid: merchantId.toLowerCase(),
      exp,
    })
  ).toString('base64url');
  const signature = createHmac('sha256', config.secret)
    .update(payload)
    .digest('base64url');
  const token = `${payload}.${signature}`;
  const wsOrigin = config.origin
    .replace(/^https:/, 'wss:')
    .replace(/^http:/, 'ws:');

  return {
    wsUrl: `${wsOrigin}/ws`,
    token,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

/** Best-effort zero-PII wakeup push to the merchant's Cloudflare DO hub. */
export async function notifyMerchantInboxRealtime(
  input: {
    merchantId: string;
    conversationId?: number;
    kind: 'message' | 'update';
  },
  env: RealtimeEnv = process.env
): Promise<boolean> {
  const config = getMerchantInboxRealtimeConfig(env);
  if (!config) return false;

  const timestamp = String(Math.floor(Date.now() / 1000));
  const rawBody = JSON.stringify({
    merchantId: input.merchantId.toLowerCase(),
    kind: input.kind,
    ...(input.conversationId !== undefined
      ? { conversationId: input.conversationId }
      : {}),
  });
  const signature = createHmac('sha256', config.secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');

  try {
    const response = await fetch(`${config.origin}/notify`, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'content-type': 'application/json',
        'x-inbox-timestamp': timestamp,
        'x-inbox-signature': signature,
      },
      body: rawBody,
      redirect: 'error',
      signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Schedules a best-effort wakeup via Next.js `after()` when inside a request
 * scope, falling back safely to fire-and-forget when unconfigured or in tests.
 */
export function scheduleMerchantInboxRealtimeNotify(
  input: {
    merchantId: string;
    conversationId?: number;
    kind: 'message' | 'update';
  },
  env: RealtimeEnv = process.env
): void {
  if (!getMerchantInboxRealtimeConfig(env)) return;
  try {
    after(() => notifyMerchantInboxRealtime(input, env));
  } catch {
    void notifyMerchantInboxRealtime(input, env);
  }
}

function ownershipSecretFor(binding: MerchantInboxBinding): Buffer {
  return createHash('sha256')
    .update(`merchant-inbox-owner-key:v1:${binding.apiAccessToken}`)
    .digest();
}

/**
 * Short-lived HMAC proof that `conversationId` was already verified to sit in
 * `binding.inboxId` (which is immutable in Chatwoot). Lets replies skip the
 * redundant `GET /conversations/{id}` roundtrip while preserving isolation.
 */
export function issueConversationOwnershipToken(
  binding: MerchantInboxBinding,
  conversationId: number,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): string {
  const exp = nowSeconds + OWNERSHIP_TOKEN_TTL_SECONDS;
  const canonical = [
    'inbox-owner:v1',
    binding.merchantId.toLowerCase(),
    String(binding.accountId),
    String(binding.inboxId),
    String(conversationId),
    String(exp),
  ].join('|');
  const sig = createHmac('sha256', ownershipSecretFor(binding))
    .update(canonical)
    .digest('base64url');
  return `${exp}.${sig}`;
}

export function verifyConversationOwnershipToken(
  binding: MerchantInboxBinding,
  conversationId: number,
  token: string | undefined,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): boolean {
  if (!token || token.length > 128) return false;
  const dot = token.indexOf('.');
  if (dot <= 0 || token.indexOf('.', dot + 1) !== -1) return false;
  const expStr = token.slice(0, dot);
  const sigStr = token.slice(dot + 1);
  if (!/^\d{9,12}$/.test(expStr)) return false;
  const exp = Number.parseInt(expStr, 10);
  if (exp <= nowSeconds) return false;

  const canonical = [
    'inbox-owner:v1',
    binding.merchantId.toLowerCase(),
    String(binding.accountId),
    String(binding.inboxId),
    String(conversationId),
    expStr,
  ].join('|');
  const expected = createHmac('sha256', ownershipSecretFor(binding))
    .update(canonical)
    .digest();
  let actual: Buffer;
  try {
    actual = Buffer.from(sigStr, 'base64url');
  } catch {
    return false;
  }
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

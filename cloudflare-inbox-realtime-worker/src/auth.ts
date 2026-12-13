const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_SHA256_PATTERN = /^[0-9a-f]{64}$/i;
const NOTIFY_MAX_SKEW_SECONDS = 300;
const TOKEN_AUDIENCE = 'merchant-inbox-ws';

export interface VerifiedWsToken {
  merchantId: string;
  exp: number;
}

export interface NotifyPayload {
  merchantId: string;
  conversationId?: number;
  kind: 'message' | 'update';
}

const encoder = new TextEncoder();

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padded = input + '='.repeat((4 - (input.length % 4)) % 4);
  const base64 = padded.replace(/-/g, '+').replace(/_/g, '/');
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!HEX_SHA256_PATTERN.test(hex)) return null;
  const bytes = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/** Verifies a short-lived `<payloadB64Url>.<sigB64Url>` WebSocket ticket. */
export async function verifyWsToken(
  token: string | null,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): Promise<VerifiedWsToken | null> {
  if (!token || !secret || token.length > 512) return null;
  const dotIndex = token.indexOf('.');
  if (dotIndex <= 0 || token.indexOf('.', dotIndex + 1) !== -1) return null;

  const payloadPart = token.slice(0, dotIndex);
  const sigPart = token.slice(dotIndex + 1);
  const signature = base64UrlToBytes(sigPart);
  const payloadBytes = base64UrlToBytes(payloadPart);
  if (!signature || !payloadBytes) return null;

  const key = await importHmacKey(secret);
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    signature,
    encoder.encode(payloadPart)
  );
  if (!valid) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(payloadBytes));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  if (
    record.aud !== TOKEN_AUDIENCE ||
    typeof record.mid !== 'string' ||
    !UUID_PATTERN.test(record.mid) ||
    typeof record.exp !== 'number' ||
    !Number.isSafeInteger(record.exp) ||
    record.exp <= nowSeconds
  ) {
    return null;
  }
  return { merchantId: record.mid.toLowerCase(), exp: record.exp };
}

/** Verifies an HMAC-SHA256 signed server wakeup request from Baci's backend. */
export async function verifyNotifyRequest(input: {
  rawBody: string;
  timestampHeader: string | null;
  signatureHeader: string | null;
  secret: string;
  nowSeconds?: number;
}): Promise<NotifyPayload | null> {
  const { rawBody, timestampHeader, signatureHeader, secret } = input;
  const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!secret || !timestampHeader || !signatureHeader) return null;
  if (!/^\d{9,12}$/.test(timestampHeader)) return null;
  const timestamp = Number.parseInt(timestampHeader, 10);
  if (Math.abs(nowSeconds - timestamp) > NOTIFY_MAX_SKEW_SECONDS) return null;

  const signature = hexToBytes(signatureHeader.trim());
  if (!signature) return null;

  const key = await importHmacKey(secret);
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    signature,
    encoder.encode(`${timestampHeader}.${rawBody}`)
  );
  if (!valid) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  const kind =
    record.kind === 'message' || record.kind === 'update'
      ? record.kind
      : 'message';
  if (
    typeof record.merchantId !== 'string' ||
    !UUID_PATTERN.test(record.merchantId)
  ) {
    return null;
  }
  const conversationId =
    typeof record.conversationId === 'number' &&
    Number.isSafeInteger(record.conversationId) &&
    record.conversationId > 0
      ? record.conversationId
      : undefined;
  return {
    merchantId: record.merchantId.toLowerCase(),
    ...(conversationId !== undefined ? { conversationId } : {}),
    kind,
  };
}

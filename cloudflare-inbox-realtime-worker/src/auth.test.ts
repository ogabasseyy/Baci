import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyNotifyRequest, verifyWsToken } from './auth';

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

describe('verifyWsToken', () => {
  it('accepts a valid unexpired token and normalizes merchantId', async () => {
    const now = 1_800_000_000;
    const token = makeWsToken({
      aud: 'merchant-inbox-ws',
      mid: MERCHANT_ID.toUpperCase(),
      exp: now + 60,
    });
    await expect(verifyWsToken(token, SECRET, now)).resolves.toEqual({
      merchantId: MERCHANT_ID,
      exp: now + 60,
    });
  });

  it('rejects expired, tampered, or wrong-audience tokens', async () => {
    const now = 1_800_000_000;
    const expired = makeWsToken({
      aud: 'merchant-inbox-ws',
      mid: MERCHANT_ID,
      exp: now - 1,
    });
    const wrongAud = makeWsToken({
      aud: 'other',
      mid: MERCHANT_ID,
      exp: now + 60,
    });
    const wrongSecret = makeWsToken(
      { aud: 'merchant-inbox-ws', mid: MERCHANT_ID, exp: now + 60 },
      'b'.repeat(48)
    );
    await expect(verifyWsToken(expired, SECRET, now)).resolves.toBeNull();
    await expect(verifyWsToken(wrongAud, SECRET, now)).resolves.toBeNull();
    await expect(verifyWsToken(wrongSecret, SECRET, now)).resolves.toBeNull();
    await expect(verifyWsToken('not-a-token', SECRET, now)).resolves.toBeNull();
  });
});

describe('verifyNotifyRequest', () => {
  it('accepts a valid HMAC-signed wakeup request', async () => {
    const now = 1_800_000_000;
    const timestamp = String(now);
    const rawBody = JSON.stringify({
      merchantId: MERCHANT_ID,
      conversationId: 42,
      kind: 'message',
    });
    await expect(
      verifyNotifyRequest({
        rawBody,
        timestampHeader: timestamp,
        signatureHeader: makeNotifySig(timestamp, rawBody),
        secret: SECRET,
        nowSeconds: now,
      })
    ).resolves.toEqual({
      merchantId: MERCHANT_ID,
      conversationId: 42,
      kind: 'message',
    });
  });

  it('rejects stale timestamps and invalid signatures', async () => {
    const now = 1_800_000_000;
    const staleTs = String(now - 301);
    const rawBody = JSON.stringify({
      merchantId: MERCHANT_ID,
      conversationId: 42,
      kind: 'message',
    });
    await expect(
      verifyNotifyRequest({
        rawBody,
        timestampHeader: staleTs,
        signatureHeader: makeNotifySig(staleTs, rawBody),
        secret: SECRET,
        nowSeconds: now,
      })
    ).resolves.toBeNull();

    await expect(
      verifyNotifyRequest({
        rawBody,
        timestampHeader: String(now),
        signatureHeader: makeNotifySig(String(now), rawBody, 'c'.repeat(48)),
        secret: SECRET,
        nowSeconds: now,
      })
    ).resolves.toBeNull();
  });
});

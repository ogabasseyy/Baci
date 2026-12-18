import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  verifyNotifyRequest,
  verifyWsToken,
} from '../../../../../cloudflare-inbox-realtime-worker/src/auth';
import { binding } from './merchant-inbox-client.test-support';
import {
  issueConversationOwnershipToken,
  issueMerchantInboxRealtimeToken,
  notifyMerchantInboxRealtime,
  verifyConversationOwnershipToken,
} from './merchant-inbox-realtime';

const SECRET = 'x'.repeat(48);
const MERCHANT_ID = '11111111-2222-4333-8444-555555555555';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('merchant-inbox-realtime', () => {
  it('returns null when unconfigured', () => {
    expect(issueMerchantInboxRealtimeToken(MERCHANT_ID, {})).toBeNull();
  });

  it('issues a WS token accepted by the Cloudflare Worker verifier', async () => {
    const now = 1_800_000_000;
    const issued = issueMerchantInboxRealtimeToken(
      MERCHANT_ID,
      {
        MERCHANT_INBOX_REALTIME_URL: 'https://inbox-rt.usebaci.com',
        MERCHANT_INBOX_REALTIME_SECRET: SECRET,
      },
      now
    );
    expect(issued).not.toBeNull();
    expect(issued?.wsUrl).toBe('wss://inbox-rt.usebaci.com/ws');

    const verified = await verifyWsToken(issued?.token ?? null, SECRET, now);
    expect(verified).toEqual({
      merchantId: MERCHANT_ID,
      exp: now + 60,
    });
  });

  it('sends an HMAC-signed wakeup verified by the Cloudflare Worker', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      const verified = await verifyNotifyRequest({
        rawBody: String(init?.body ?? ''),
        timestampHeader: headers['x-inbox-timestamp'] ?? null,
        signatureHeader: headers['x-inbox-signature'] ?? null,
        secret: SECRET,
      });
      expect(verified).toEqual({
        merchantId: MERCHANT_ID,
        conversationId: 77,
        kind: 'message',
      });
      return Response.json({ ok: true, delivered: 1 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const ok = await notifyMerchantInboxRealtime(
      { merchantId: MERCHANT_ID, conversationId: 77, kind: 'message' },
      {
        MERCHANT_INBOX_REALTIME_URL: 'https://inbox-rt.usebaci.com',
        MERCHANT_INBOX_REALTIME_SECRET: SECRET,
      }
    );
    expect(ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('issues and verifies conversation ownership tokens scoped to binding and conversation', () => {
    const now = 1_800_000_000;
    const token = issueConversationOwnershipToken(binding, 7, now);

    expect(verifyConversationOwnershipToken(binding, 7, token, now + 10)).toBe(
      true
    );
    expect(verifyConversationOwnershipToken(binding, 8, token, now + 10)).toBe(
      false
    );
    expect(
      verifyConversationOwnershipToken(
        { ...binding, inboxId: 21 },
        7,
        token,
        now + 10
      )
    ).toBe(false);
    expect(
      verifyConversationOwnershipToken(binding, 7, token, now + 1_000)
    ).toBe(false);
  });
});

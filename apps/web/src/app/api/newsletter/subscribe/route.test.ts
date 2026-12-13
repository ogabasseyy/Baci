import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/server', async () => {
  const actual =
    await vi.importActual<typeof import('next/server')>('next/server');

  return {
    ...actual,
    after: (callback: () => void | Promise<void>) => {
      void Promise.resolve()
        .then(callback)
        .catch(() => undefined);
    },
  };
});

const mockRpc = vi.fn();
const mockSubscribeVerified = vi.fn();

vi.mock('./subscribe-verified-newsletter', () => ({
  subscribeVerifiedNewsletter: (...args: unknown[]) =>
    mockSubscribeVerified(...args),
}));
const mockFrom = vi.fn();

vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => ({
    from: mockFrom,
    rpc: mockRpc,
  }),
}));

const mockSendEmail = vi.fn();

vi.mock('@/lib/zeptomail', () => ({
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
}));

const mockVerifyTurnstileToken = vi.fn();

vi.mock('@/lib/turnstile', () => ({
  verifyTurnstileToken: (...args: unknown[]) =>
    mockVerifyTurnstileToken(...args),
}));

const mockSyncZohoNewsletterSubscriber = vi.fn();

vi.mock('@/lib/zoho-newsletter-subscription', () => ({
  syncZohoNewsletterSubscriber: (...args: unknown[]) =>
    mockSyncZohoNewsletterSubscriber(...args),
}));

import { DELETE, POST } from './route';

const merchantId = '4db63f48-3577-4ef3-9e09-e3ec6af7a5a2';

function makeRequest(body: Record<string, unknown>) {
  return new NextRequest('http://localhost:3000/api/newsletter/subscribe', {
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
    method: 'POST',
  });
}

async function flushAfterCallbacks() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('POST /api/newsletter/subscribe', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSubscribeVerified.mockResolvedValue({
      data: 'subscribed',
      error: null,
    });
    mockFrom.mockReturnValue({
      select: () => ({
        eq: () => ({
          single: () => ({
            data: { business_name: 'Ogabassey' },
            error: null,
          }),
        }),
      }),
    });
    mockSendEmail.mockResolvedValue({ success: true });
    mockVerifyTurnstileToken.mockResolvedValue({ ok: true, skipped: true });
    mockSyncZohoNewsletterSubscriber.mockResolvedValue({ status: 'synced' });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('rejects a production signup when Turnstile verification was skipped', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    mockVerifyTurnstileToken.mockResolvedValue({ ok: true, skipped: true });

    const response = await POST(
      makeRequest({ email: 'subscriber@example.com' })
    );

    expect(response.status).toBe(403);
    expect(mockSubscribeVerified).not.toHaveBeenCalled();
  });

  it('sends a ZeptoMail welcome email and syncs new subscribers to Zoho Campaigns', async () => {
    const res = await POST(
      makeRequest({
        email: 'Customer@Example.com',
        merchantId,
        source: 'footer',
      })
    );
    await flushAfterCallbacks();

    expect(res.status).toBe(200);
    expect(mockSubscribeVerified).toHaveBeenCalledWith({
      p_email: 'customer@example.com',
      p_merchant_id: merchantId,
      p_source: 'footer',
    });
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        emailType: 'newsletter',
        fromName: 'Ogabassey',
        merchantId,
        auditContext: {
          merchantId,
          metadata: { source: 'footer' },
        },
        to: 'customer@example.com',
      })
    );
    expect(mockSyncZohoNewsletterSubscriber).toHaveBeenCalledWith({
      email: 'customer@example.com',
      merchantId,
      source: 'footer',
    });
  });

  it('syncs resubscribed contacts to Zoho without resending the welcome email', async () => {
    mockSubscribeVerified.mockResolvedValue({
      data: 'resubscribed',
      error: null,
    });

    const res = await POST(
      makeRequest({
        email: 'customer@example.com',
        merchantId,
        source: 'popup',
      })
    );
    await flushAfterCallbacks();

    expect(res.status).toBe(200);
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockSyncZohoNewsletterSubscriber).toHaveBeenCalledWith({
      email: 'customer@example.com',
      merchantId,
      source: 'popup',
    });
  });

  it('does not sync already-subscribed contacts again', async () => {
    mockSubscribeVerified.mockResolvedValue({
      data: 'already_subscribed',
      error: null,
    });

    const res = await POST(
      makeRequest({
        email: 'customer@example.com',
        merchantId,
        source: 'widget',
      })
    );
    await flushAfterCallbacks();

    expect(res.status).toBe(200);
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockSyncZohoNewsletterSubscriber).not.toHaveBeenCalled();
  });

  it.each([
    'subscribed',
    'resubscribed',
  ] as const)('does not emit duplicate console.error logs when %s Zoho sync returns failed', async (rpcOutcome) => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    mockSubscribeVerified.mockResolvedValue({ data: rpcOutcome, error: null });
    mockSyncZohoNewsletterSubscriber.mockResolvedValue({
      error: 'Zoho Campaigns request timed out after 15000ms',
      status: 'failed',
    });

    const res = await POST(
      makeRequest({
        email: 'customer@example.com',
        merchantId,
        source: 'footer',
      })
    );
    await flushAfterCallbacks();

    expect(res.status).toBe(200);
    expect(mockSyncZohoNewsletterSubscriber).toHaveBeenCalledTimes(1);
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it('accepts santa as a valid newsletter subscription source', async () => {
    const res = await POST(
      makeRequest({
        email: 'santa-fan@example.com',
        merchantId,
        source: 'santa',
      })
    );
    await flushAfterCallbacks();

    expect(res.status).toBe(200);
    expect(mockSubscribeVerified).toHaveBeenCalledWith({
      p_email: 'santa-fan@example.com',
      p_merchant_id: merchantId,
      p_source: 'santa',
    });
    expect(mockSyncZohoNewsletterSubscriber).toHaveBeenCalledWith({
      email: 'santa-fan@example.com',
      merchantId,
      source: 'santa',
    });
  });

  it('rejects requests when Turnstile verification fails', async () => {
    mockVerifyTurnstileToken.mockResolvedValue({
      ok: false,
      reason: 'verification_failed',
    });

    const res = await POST(
      makeRequest({
        email: 'bot@example.com',
        merchantId,
        source: 'footer',
        turnstileToken: 'bad-token',
      })
    );

    expect(res.status).toBe(403);
    expect(mockSubscribeVerified).not.toHaveBeenCalled();
  });

  it('forwards turnstileToken and client IP header to verifyTurnstileToken', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/newsletter/subscribe',
      {
        body: JSON.stringify({
          email: 'human@example.com',
          merchantId,
          source: 'widget',
          turnstileToken: 'cf-tok-123',
        }),
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': '203.0.113.42',
        },
        method: 'POST',
      }
    );

    const res = await POST(req);
    await flushAfterCallbacks();

    expect(res.status).toBe(200);
    expect(mockVerifyTurnstileToken).toHaveBeenCalledWith({
      token: 'cf-tok-123',
      expectedAction: 'newsletter_subscribe',
      remoteIp: '203.0.113.42',
    });
  });
});

describe('DELETE /api/newsletter/subscribe', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRpc.mockResolvedValue({ data: true, error: null });
  });

  it('unsubscribes in Supabase via unsubscribe_newsletter RPC', async () => {
    const res = await DELETE(
      new NextRequest('http://localhost:3000/api/newsletter/subscribe', {
        body: JSON.stringify({
          email: 'Leave@Example.com',
          merchantId,
        }),
        headers: { 'Content-Type': 'application/json' },
        method: 'DELETE',
      })
    );
    await flushAfterCallbacks();

    expect(res.status).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('unsubscribe_newsletter', {
      p_email: 'leave@example.com',
      p_merchant_id: merchantId,
    });
  });
});

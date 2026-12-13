import { afterEach, describe, expect, it, vi } from 'vitest';
import { subscribeVerifiedNewsletter } from './subscribe-verified-newsletter';

function token(role: string) {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'ES256' })}.${encode({
    role,
    exp: Math.floor(Date.now() / 1000) + 60,
  })}.signature`;
}

const params = {
  p_email: 'subscriber@example.com',
  p_merchant_id: null,
  p_source: 'footer',
} as const;

describe('subscribeVerifiedNewsletter', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('keeps the scoped bearer separate from the public API key', async () => {
    const intakeToken = token('newsletter_intake');
    vi.stubEnv('NEWSLETTER_INTAKE_TOKEN', intakeToken);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'sb_publishable_test');
    vi.stubEnv(
      'NEXT_PUBLIC_SUPABASE_URL',
      'https://aivqthbxdshhltbwipbr.supabase.co'
    );
    const fetch = vi.fn().mockResolvedValue(Response.json('subscribed'));
    vi.stubGlobal('fetch', fetch);

    expect(await subscribeVerifiedNewsletter(params)).toEqual({
      data: 'subscribed',
      error: null,
    });
    expect(fetch).toHaveBeenCalledWith(
      'https://aivqthbxdshhltbwipbr.supabase.co/rest/v1/rpc/subscribe_newsletter',
      expect.objectContaining({
        body: JSON.stringify(params),
        headers: expect.objectContaining({
          apikey: 'sb_publishable_test',
          Authorization: `Bearer ${intakeToken}`,
        }),
      })
    );
  });

  it('fails closed without a newsletter intake credential', async () => {
    vi.stubEnv('NEWSLETTER_INTAKE_TOKEN', token('service_role'));
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'sb_publishable_test');
    vi.stubEnv(
      'NEXT_PUBLIC_SUPABASE_URL',
      'https://aivqthbxdshhltbwipbr.supabase.co'
    );
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    expect(await subscribeVerifiedNewsletter(params)).toEqual({
      data: null,
      error: 'Newsletter intake credential is unavailable',
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

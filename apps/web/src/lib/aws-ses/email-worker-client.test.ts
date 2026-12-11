import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmailWorkerClient } from './email-worker-client';

const { createClient, rpc } = vi.hoisted(() => ({
  createClient: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@supabase/supabase-js', () => ({ createClient }));

const merchantId = '6b5cb8a4-5575-456c-b936-8cdfae30db74';
const url = 'https://aivqthbxdshhltbwipbr.supabase.co';
const anonKey = 'sb_publishable_test';
const future = Math.floor(Date.now() / 1000) + 600;

function token(role: string, exp = future) {
  const encode = (data: object) =>
    Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${encode({ alg: 'ES256' })}.${encode({ role, merchant_id: merchantId, exp })}.signature`;
}

const env = {
  NEXT_PUBLIC_SUPABASE_URL: url,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
  EMAIL_MARKETING_WORKER_TOKEN: token('email_marketing_worker'),
};

describe('createEmailWorkerClient', () => {
  beforeEach(() => {
    rpc.mockReset();
    createClient.mockReset().mockImplementation(() => ({ rpc }));
  });

  it('uses the public API key and sends the scoped token as a bearer', () => {
    const result = createEmailWorkerClient(env);

    expect(result.merchantId).toBe(merchantId);
    expect(createClient).toHaveBeenCalledWith(
      url,
      anonKey,
      expect.objectContaining({
        global: expect.objectContaining({
          headers: {
            Authorization: `Bearer ${env.EMAIL_MARKETING_WORKER_TOKEN}`,
          },
        }),
      })
    );
  });

  it('maps the shared state transitions to worker-scoped RPCs', () => {
    const { supabase } = createEmailWorkerClient(env);
    supabase.rpc('claim_email_campaign_delivery_with_quota', {
      p_campaign_id: 'id',
    });

    expect(rpc).toHaveBeenCalledWith(
      'email_worker_claim_delivery',
      { p_campaign_id: 'id' },
      undefined
    );
  });

  it.each([
    { EMAIL_MARKETING_WORKER_TOKEN: token('service_role') },
    { EMAIL_MARKETING_WORKER_TOKEN: token('email_marketing_worker', 1) },
    { NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_secret_test' },
    { NEXT_PUBLIC_SUPABASE_URL: 'https://untrusted.example.com' },
  ])('rejects misconfigured authority before creating a client', (override) => {
    expect(() => createEmailWorkerClient({ ...env, ...override })).toThrow();
    expect(createClient).not.toHaveBeenCalled();
  });
});

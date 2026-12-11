import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const authenticateApiRequestMock = vi.fn();
const getUserAccessMock = vi.fn();
const hasPermissionMock = vi.fn();
const checkCsrfProtectionMock = vi.fn();
const getAwsSesConfigMock = vi.fn();

const insertedPayloads: unknown[] = [];

vi.mock('@/lib/aws-ses/config', () => ({
  getAwsSesConfig: () => getAwsSesConfigMock(),
}));

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: (...args: unknown[]) =>
    authenticateApiRequestMock(...args),
  getUserAccess: (...args: unknown[]) => getUserAccessMock(...args),
  hasPermission: (...args: unknown[]) => hasPermissionMock(...args),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: (...args: unknown[]) => checkCsrfProtectionMock(...args),
}));

import { GET, POST } from './route';

function makeSupabaseMock() {
  return {
    from: (table: string) => {
      if (table === 'email_tenants') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        };
      }
      if (table === 'email_campaigns') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: async () => ({
                  data: [
                    {
                      id: 'camp-1',
                      merchant_id: 'merchant-1',
                      name: 'VIP Warm-Up',
                      subject: 'Santa is loading the sleigh',
                      segment: 'recent_buyers_2026',
                      status: 'draft',
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          }),
          insert: (values: unknown) => {
            insertedPayloads.push(values);
            return {
              select: () => ({
                single: async () => ({
                  data: { id: 'camp-new', ...(values as object) },
                  error: null,
                }),
              }),
            };
          },
        };
      }
      if (table === 'merchants') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  business_name: 'Ogabassey',
                  slug: 'ogabassey',
                  support_email: 'support@ogabassey.com',
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === 'domains') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: async () => ({
            data: { domain: 'ogabassey.com' },
            error: null,
          }),
        };
        return chain;
      }
      throw new Error(`Unexpected table ${table}`);
    },
  };
}

describe('/api/merchant/email-campaigns', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    insertedPayloads.length = 0;
    getAwsSesConfigMock.mockReturnValue({
      region: 'eu-west-1',
      configured: false,
    });
    authenticateApiRequestMock.mockResolvedValue({
      user: { id: 'user-1' },
      supabase: makeSupabaseMock(),
    });
    getUserAccessMock.mockResolvedValue({ merchantId: 'merchant-1' });
    hasPermissionMock.mockReturnValue(true);
    checkCsrfProtectionMock.mockResolvedValue({ valid: true });
  });

  it('lists campaigns, SES config flag, and Santa 2026 presets', async () => {
    const res = await GET(
      new NextRequest('http://localhost:3000/api/merchant/email-campaigns')
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.sesConfigured).toBe(false);
    expect(json.campaigns).toHaveLength(1);
    expect(json.santaPresets).toHaveLength(6);
  });

  it('creates a staged Santa 2026 preset campaign draft', async () => {
    const res = await POST(
      new NextRequest('http://localhost:3000/api/merchant/email-campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ presetId: 'santa-2026-vip-warmup' }),
      })
    );
    const json = await res.json();

    expect(res.status).toBe(201);
    expect(json.campaign.template_key).toBe('santa-2026-vip-warmup');
    expect(insertedPayloads[0]).toMatchObject({
      merchant_id: 'merchant-1',
      segment: 'recent_buyers_2026',
      status: 'draft',
    });
    const inserted = insertedPayloads[0] as {
      html_body: string;
      text_body: string;
      subject: string;
    };
    expect(inserted.html_body).toContain('{{first_name}}');
    expect(inserted.html_body).toContain('{{unsubscribe_url}}');
    expect(inserted.html_body).toContain('Big wishes.');
    expect(inserted.html_body).not.toContain('<img');
    expect(inserted.subject).toContain('{{first_name}}');
  });

  it('returns 401 when unauthenticated', async () => {
    authenticateApiRequestMock.mockResolvedValue({
      error: 'Unauthorized',
      user: null,
      supabase: null,
    });

    const res = await GET(
      new NextRequest('http://localhost:3000/api/merchant/email-campaigns')
    );
    expect(res.status).toBe(401);
  });
});

import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ssrClient = { from: vi.fn() };
const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  createPublicClient: vi.fn(),
  createServerClient: vi.fn(),
  createServiceClient: vi.fn(),
  fanout: vi.fn(),
  record: vi.fn(),
  resolveContext: vi.fn(),
}));

vi.mock('@supabase/ssr', () => ({
  createServerClient: mocks.createServerClient,
}));
vi.mock('@/lib/events/event-ingress-capability', () => ({
  createEventIngressClient: () => ({ from: vi.fn() }),
}));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: mocks.createPublicClient,
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}));
vi.mock('next/server', async () => {
  const actual =
    await vi.importActual<typeof import('next/server')>('next/server');
  return { ...actual, after: mocks.after };
});
vi.mock('@/lib/analytics/send-to-ad-platforms', () => ({
  isConversionEvent: () => false,
  normalizeEventType: (name: string) => name,
}));
vi.mock('@/lib/analytics/trusted-server-ad-platform-fanout', () => ({
  trustedServerAdPlatformFanout: mocks.fanout,
}));
vi.mock('@/lib/events/event-pipeline-config', () => ({
  isEventPipelineEnqueueEnabled: () => true,
  isLegacyAnalyticsFanoutDisabled: () => false,
  isUnverifiedEventTelemetryEnabled: () => false,
}));
vi.mock('@/lib/events/event-ingress-context', () => ({
  resolveEventIngressContext: mocks.resolveContext,
}));
vi.mock('@/lib/events/record-analytics-domain-event', () => ({
  recordAnalyticsDomainEvent: mocks.record,
}));

const { POST } = await import('./route');
const MERCHANT_ID = '019bbd89-8f5f-7f8c-a4fd-42b5d7e7a235';

describe('POST /api/events cookie context client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createServerClient.mockReturnValue(ssrClient);
    mocks.record.mockResolvedValue({ queue_message_id: 1 });
  });

  it('uses cookie-aware SSR client when a Supabase auth cookie is present in durable mode', async () => {
    const session = {
      access_token: 'preview-owner-jwt',
      expires_at: Math.floor(Date.now() / 1_000) + 3_600,
      expires_in: 3_600,
      refresh_token: 'preview-refresh',
      token_type: 'bearer',
      user: { id: '019bbd89-8f5f-7f8c-a4fd-42b5d7e7a001' },
    };
    const previewCookie = `sb-mock-auth-token=base64-${Buffer.from(
      JSON.stringify(session),
      'utf8'
    ).toString('base64url')}`;
    mocks.resolveContext.mockResolvedValue({
      merchantId: MERCHANT_ID,
      ok: true,
      trustLevel: 'tenant_verified_client',
      verified: true,
    });

    const authRequest = new NextRequest('https://shop.usebaci.com/api/events', {
      body: JSON.stringify({
        analytics_consent: true,
        event_type: 'page_view',
        marketing_consent: true,
        merchant_id: MERCHANT_ID,
        page_url: 'https://shop.usebaci.com/products',
      }),
      headers: {
        cookie: previewCookie,
        host: 'shop.usebaci.com',
        'x-merchant-slug': 'shop',
      },
      method: 'POST',
    });

    const response = await POST(authRequest);
    expect(response.status).toBe(200);
    expect(mocks.createPublicClient).not.toHaveBeenCalled();
    expect(mocks.createServerClient).toHaveBeenCalledTimes(1);
    expect(mocks.resolveContext).toHaveBeenCalledWith(
      expect.objectContaining({ supabase: ssrClient })
    );
  });
});

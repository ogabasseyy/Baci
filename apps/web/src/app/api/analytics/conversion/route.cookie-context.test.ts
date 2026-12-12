import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONVERSION_EVENT_TIME as FIXED_EVENT_TIME,
  CONVERSION_MERCHANT_ID as MERCHANT_ID,
  conversionRouteRequest as request,
} from './conversion-route.test-support';

const mocks = vi.hoisted(() => ({
  createPublicClient: vi.fn(),
  createServiceClient: vi.fn(),
  fanout: vi.fn(),
  from: vi.fn(),
  record: vi.fn(),
  resolveContext: vi.fn(),
}));

vi.mock('@/lib/events/event-ingress-capability', () => ({
  createEventIngressClient: () => ({ from: mocks.from }),
}));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: mocks.createPublicClient,
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}));
vi.mock('@/lib/events/event-ingress-context', () => ({
  resolveEventIngressContext: mocks.resolveContext,
}));
vi.mock('@/lib/events/event-pipeline-config', () => ({
  isEventPipelineEnqueueEnabled: () => true,
  isLegacyAnalyticsFanoutDisabled: () => false,
  isUnverifiedEventTelemetryEnabled: () => false,
}));
vi.mock('@/lib/events/record-analytics-domain-event', () => ({
  recordAnalyticsDomainEvent: mocks.record,
}));
vi.mock('@/lib/analytics/send-to-ad-platforms', () => ({
  normalizeEventType: (name: string) =>
    name === 'START_CHECKOUT' ? 'begin_checkout' : undefined,
}));
vi.mock('@/lib/analytics/trusted-server-ad-platform-fanout', () => ({
  trustedServerAdPlatformFanout: mocks.fanout,
}));
vi.mock('@/lib/facebook-capi', () => ({ generateEventId: () => 'event-1' }));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { POST } from './route';

describe('POST /api/analytics/conversion cookie context resolution', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXED_EVENT_TIME * 1_000));
    mocks.createPublicClient.mockReturnValue({ from: mocks.from });
    mocks.createServiceClient.mockReturnValue({ from: mocks.from });
    mocks.fanout.mockResolvedValue({ facebook: { success: true } });
    mocks.record.mockResolvedValue({ queue_message_id: 1 });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('uses cookie-aware context resolution when a Supabase auth cookie is present', async () => {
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
    const fetchSpy = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(Response.json({ id: MERCHANT_ID }));
    vi.stubGlobal('fetch', fetchSpy);
    mocks.resolveContext.mockResolvedValue({
      merchantId: MERCHANT_ID,
      ok: true,
      trustLevel: 'tenant_verified_client',
      verified: true,
    });

    const response = await POST(request({}, { cookie: previewCookie }));

    expect(response.status).toBe(200);
    expect(mocks.createPublicClient).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const firstHeaders = new Headers(fetchSpy.mock.calls[0]?.[1]?.headers);
    expect(firstHeaders.get('authorization')).toBe('Bearer preview-owner-jwt');
    expect(mocks.resolveContext).toHaveBeenCalled();
  });

  it('returns 403 in durable mode for an unpublished store when the owner cookie is expired (noise-free anon fallback)', async () => {
    const expiredSession = {
      access_token: 'expired-owner-jwt',
      expires_at: Math.floor(Date.now() / 1_000) - 300,
      expires_in: 3_600,
      refresh_token: 'still-valid-refresh-token',
      token_type: 'bearer',
      user: { id: '019bbd89-8f5f-7f8c-a4fd-42b5d7e7a001' },
    };
    const expiredCookie = `sb-mock-auth-token=base64-${Buffer.from(
      JSON.stringify(expiredSession),
      'utf8'
    ).toString('base64url')}`;
    const merchant = {
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      select: vi.fn().mockReturnThis(),
    };
    mocks.from.mockImplementation(() => merchant);
    mocks.resolveContext.mockResolvedValue({
      merchantId: MERCHANT_ID,
      ok: true,
      trustLevel: 'anonymous_client',
      verified: false,
    });

    const response = await POST(request({}, { cookie: expiredCookie }));

    expect(response.status).toBe(403);
    expect(mocks.createPublicClient).toHaveBeenCalledWith({
      clientInfo: 'analytics-context',
    });
    expect(mocks.record).not.toHaveBeenCalled();
  });
});

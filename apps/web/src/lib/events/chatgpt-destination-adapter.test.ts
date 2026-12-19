import type { DomainEventV1 } from '@baci/shared/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deliverDomainEvent } from './deliver-domain-event';
import { createEventPipelineServiceRoleTestClient } from './event-pipeline-service-role-test-client';
import { resolveEventRoute } from './event-route-resolution';

const event: DomainEventV1 = {
  data: { order_id: 'order-1' },
  domain_event_id: '019bbd89-8f5f-7f8c-a4fd-42b5d7e7a234',
  event_name: 'analytics.purchase.completed.v1',
  external_event_id: 'stable-order-1',
  idempotency_key: 'paid-order-ad-tracking:order-1',
  merchant_id: '019bbd89-8f5f-7f8c-a4fd-42b5d7e7a235',
  metadata: { environment: 'test' },
  occurred_at: '2026-10-24T10:00:00.000Z',
  producer: 'worker',
  schema_version: 1,
  source: {},
  subject: { id: 'order-1', type: 'order' },
  trust_level: 'server',
};
afterEach(() => vi.unstubAllGlobals());
function transport(
  paymentStatus = 'paid',
  consent = true,
  configured = true,
  hasKey = true,
  analyticsConsent = consent
) {
  return vi.fn<typeof globalThis.fetch>(async (input) => {
    const url = String(input);
    if (url.includes('/merchants?'))
      return Response.json({
        slug: 'ogabassey',
        plan_tier: 'pro',
        plan_expires_at: null,
        premium_features: [],
        offline_conversions_enabled: true,
      });
    if (url.includes('/merchant_feature_settings?'))
      return Response.json({ chatgpt_pixel_id: configured ? 'pixel' : null });
    if (url.includes('/merchant_chatgpt_ads_credentials?'))
      return Response.json(hasKey ? { capi_key: 'server-secret' } : null);
    if (url.includes('/domains?'))
      return Response.json({ domain: 'ogabassey.com' });
    if (url.includes('/orders?'))
      return Response.json({
        id: 'order-1',
        payment_status: paymentStatus,
        total: '12500',
        currency: 'NGN',
        customer_phone: '08031234567',
        shipping_address: { country: 'Nigeria' },
        ad_tracking: {
          chatgptConsent: consent,
          analyticsConsent,
          oppref: 'click',
        },
        order_items: [],
      });
    throw new Error('Unexpected database request');
  });
}
describe('ChatGPT durable paid-order wiring', () => {
  it('routes and delivers the canonical paid event through the existing dispatcher', async () => {
    const route = resolveEventRoute(event);
    expect(route.kind === 'route' && route.destinations).toContain('chatgpt');
    const db = transport();
    const provider = vi.fn().mockResolvedValue(Response.json({}));
    vi.stubGlobal('fetch', provider);
    const result = await deliverDomainEvent({
      supabase: createEventPipelineServiceRoleTestClient(db),
      destination: 'chatgpt',
      event,
    });
    expect(result).toMatchObject({
      success: true,
      terminalOutcome: 'delivered',
    });
    expect(provider).toHaveBeenCalledTimes(1);
    const body = JSON.parse(provider.mock.calls[0][1].body);
    expect(body.events[0]).toMatchObject({
      id: 'stable-order-1',
      timestamp_ms: Date.parse(event.occurred_at),
      data: { amount: 1250000, currency: 'NGN' },
    });
  });
  it.each([
    'unpaid',
    'pending',
    'failed',
    'partially_paid',
    'cancelled',
  ])('rejects %s orders before provider delivery', async (status) => {
    const provider = vi.fn();
    vi.stubGlobal('fetch', provider);
    const result = await deliverDomainEvent({
      supabase: createEventPipelineServiceRoleTestClient(transport(status)),
      destination: 'chatgpt',
      event,
    });
    expect(result.success).toBe(false);
    expect(provider).not.toHaveBeenCalled();
  });
  it('skips denied consent without reading the credential', async () => {
    const db = transport('paid', false);
    const provider = vi.fn();
    vi.stubGlobal('fetch', provider);
    const result = await deliverDomainEvent({
      supabase: createEventPipelineServiceRoleTestClient(db),
      destination: 'chatgpt',
      event,
    });
    expect(result).toMatchObject({ success: true, terminalOutcome: 'skipped' });
    expect(provider).not.toHaveBeenCalled();
    expect(
      db.mock.calls.some(([url]) =>
        String(url).includes('merchant_chatgpt_ads_credentials')
      )
    ).toBe(false);
  });
  it('does not route client observations to ChatGPT', () => {
    expect(
      resolveEventRoute({
        ...event,
        producer: 'web',
        trust_level: 'tenant_verified_client',
      }).kind
    ).toBe('dead_letter');
  });
  it('marks a lost provider response as indeterminate for the existing worker', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('lost response'))
    );
    const result = await deliverDomainEvent({
      supabase: createEventPipelineServiceRoleTestClient(transport()),
      destination: 'chatgpt',
      event,
    });
    expect(result).toMatchObject({
      success: false,
      requestMayHaveBeenSent: true,
      errorCode: 'provider_transport_failed',
    });
  });
  it('returns the HTTP status for the worker retry classifier', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('redacted', { status: 429 }))
    );
    const result = await deliverDomainEvent({
      supabase: createEventPipelineServiceRoleTestClient(transport()),
      destination: 'chatgpt',
      event,
    });
    expect(result).toMatchObject({
      success: false,
      httpStatus: 429,
      requestMayHaveBeenSent: false,
    });
  });
  it('skips a merchant without a configured pixel before reading the key', async () => {
    const db = transport('paid', true, false);
    const provider = vi.fn();
    vi.stubGlobal('fetch', provider);
    const result = await deliverDomainEvent({
      supabase: createEventPipelineServiceRoleTestClient(db),
      destination: 'chatgpt',
      event,
    });
    expect(result).toMatchObject({
      success: true,
      terminalOutcome: 'skipped',
      providerResponseId: 'not_configured',
    });
    expect(provider).not.toHaveBeenCalled();
    expect(
      db.mock.calls.some(([input]) =>
        String(input).includes('merchant_chatgpt_ads_credentials')
      )
    ).toBe(false);
  });
  it('skips a missing server key without sending a provider event', async () => {
    const provider = vi.fn();
    vi.stubGlobal('fetch', provider);
    const result = await deliverDomainEvent({
      supabase: createEventPipelineServiceRoleTestClient(
        transport('paid', true, true, false)
      ),
      destination: 'chatgpt',
      event,
    });
    expect(result).toMatchObject({
      success: true,
      terminalOutcome: 'skipped',
      providerResponseId: 'not_configured',
    });
    expect(provider).not.toHaveBeenCalled();
  });
});

const submission: DomainEventV1 = {
  ...event,
  producer: 'database',
  trust_level: 'database',
  event_name: 'analytics.checkout_submitted.v1',
  source: { schema: 'public', table: 'orders', operation: 'INSERT' },
  external_event_id: 'checkout:order-1',
  idempotency_key: 'chatgpt-checkout:order-1',
};
it.each([
  'pending',
  'paid',
  'bnpl_pending',
])('sends the distinct checkout submission without claiming revenue for %s', async (status) => {
  expect(resolveEventRoute(submission)).toEqual({
    kind: 'route',
    destinations: ['chatgpt'],
  });
  const provider = vi.fn().mockResolvedValue(Response.json({}));
  vi.stubGlobal('fetch', provider);
  const result = await deliverDomainEvent({
    supabase: createEventPipelineServiceRoleTestClient(transport(status)),
    destination: 'chatgpt',
    event: submission,
  });
  expect(result.terminalOutcome).toBe('delivered');
  const payload = JSON.parse(provider.mock.calls[0][1].body).events[0];
  expect(payload).toMatchObject({
    type: 'custom',
    custom_event_name: 'checkout_submitted',
    id: 'checkout:order-1',
    data: { type: 'custom' },
    user: {
      countries: ['NG'],
      phone_numbers_sha256: [expect.stringMatching(/^[a-f0-9]{64}$/)],
    },
  });
  expect(payload.data).not.toHaveProperty('amount');
  expect(JSON.stringify(payload)).not.toContain('08031234567');
});
it('rejects untrusted submissions and skips withdrawn consent', async () => {
  const provider = vi.fn();
  vi.stubGlobal('fetch', provider);
  const supabase = createEventPipelineServiceRoleTestClient(
    transport('pending', false)
  );
  for (const invalid of [
    { ...submission, source: {} },
    {
      ...submission,
      producer: 'web' as const,
      trust_level: 'authenticated_client' as const,
    },
    { ...submission, external_event_id: 'stable-order-1' },
  ]) {
    expect(
      (
        await deliverDomainEvent({
          supabase,
          destination: 'chatgpt',
          event: invalid,
        })
      ).success
    ).toBe(false);
  }
  expect(
    (
      await deliverDomainEvent({
        supabase,
        destination: 'chatgpt',
        event: submission,
      })
    ).terminalOutcome
  ).toBe('skipped');
  expect(provider).not.toHaveBeenCalled();
});

it.each([
  [false, true],
  [true, false],
])('requires both stored flags for a submission (%s, %s)', async (measurement, analytics) => {
  const provider = vi.fn();
  vi.stubGlobal('fetch', provider);
  const result = await deliverDomainEvent({
    supabase: createEventPipelineServiceRoleTestClient(
      transport('pending', measurement, true, true, analytics)
    ),
    destination: 'chatgpt',
    event: submission,
  });
  expect(result.providerResponseId).toBe('measurement_consent_denied');
  expect(provider).not.toHaveBeenCalled();
});

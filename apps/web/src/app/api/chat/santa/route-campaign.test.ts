import './route.test-support';
import { generateText } from 'ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCachedSantaProducts } from '@/ai/santa-data';
import { resolveAgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { SANTA_MERCHANT_SLUG_HEADER } from '@/lib/agentic/santa-merchant-slug-header';
import type { CachedMerchant } from '@/lib/cached-data';
import { getMerchantByIdentifierOrAlias } from '@/lib/get-merchant-by-identifier-or-alias';
import { sanitizeHtml } from '@/lib/sanitize';
import { POST } from './route';
import {
  makeRequest,
  respondByModel,
  wishOpeningTime,
} from './route.test-support';
import { logSantaInteraction } from './santa-analytics';

vi.mock('@/lib/get-merchant-by-identifier-or-alias', () => ({
  getMerchantByIdentifierOrAlias: vi.fn(),
}));

const wish = { messages: [{ role: 'user', content: 'I want a phone!' }] };
const testMarker = 'synthetic-Santa-request-marker';
const unavailableStorefront = {
  error: 'Santa chat is unavailable for this storefront',
};
const configuredMerchant: CachedMerchant = {
  id: 'configured-merchant-id',
  slug: 'configured-shop',
  business_name: 'Configured Shop',
  site_title: 'Configured Shop',
  site_tagline: '',
  site_description: '',
  business_type: 'retail',
  logo_url: '',
  phone: '',
  email: '',
  business_address: '',
  payout_currency: 'NGN',
  price_negotiation_enabled: true,
  is_published: true,
  template_id: 'starter',
  plan_tier: 'starter',
  premium_features: {},
};

async function useRealTenantLookup() {
  const actual = await vi.importActual<{
    resolveAgenticChatTenant: typeof resolveAgenticChatTenant;
  }>('@/lib/agentic/agentic-chat-tenant');
  vi.stubEnv('BACI_AGENTIC_MERCHANT_SLUG', configuredMerchant.slug);
  vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'shops.example');
  vi.mocked(resolveAgenticChatTenant).mockImplementationOnce(
    actual.resolveAgenticChatTenant
  );
}

function makePrivateWish(host: string, merchantHint: string): Request {
  const request = makeRequest({
    messages: [{ role: 'user', content: testMarker }],
  });
  request.headers.set('authorization', `Bearer ${testMarker}`);
  request.headers.set('host', host);
  request.headers.set('x-baci-storefront-slug', merchantHint);
  return request;
}

async function expectPublicRejection(
  response: Response,
  status: 409 | 503,
  payload: Record<string, string>
) {
  expect(response.status).toBe(status);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get(SANTA_MERCHANT_SLUG_HEADER)).toBeNull();
  expect(Array.from(response.headers.values()).join(' ')).not.toContain(
    testMarker
  );
  expect(await response.json()).toEqual(payload);
  expect(sanitizeHtml).not.toHaveBeenCalled();
  expect(getCachedSantaProducts).not.toHaveBeenCalled();
  expect(generateText).not.toHaveBeenCalled();
  expect(logSantaInteraction).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  respondByModel({ 'mock-active-model': 'Ho ho ho!' });
});

afterEach(() => {
  vi.mocked(resolveAgenticChatTenant).mockReset();
  vi.mocked(getMerchantByIdentifierOrAlias).mockReset();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('Santa wish season', () => {
  it('rejects standard wishes a millisecond before December 25 in Lagos', async () => {
    vi.setSystemTime(wishOpeningTime.getTime() - 1);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const response = await POST(makePrivateWish('shops.example', testMarker));

    await expectPublicRejection(response, 409, {
      error: 'Santa is not taking wishes right now',
      code: 'SANTA_WISHES_NOT_OPEN',
      message:
        'Santa starts taking wishes on December 25. You can still ask us a question.',
    });
    expect(resolveAgenticChatTenant).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('returns the same pre-opening notice for an unknown storefront', async () => {
    vi.setSystemTime(wishOpeningTime.getTime() - 1);
    const expected = await POST(makeRequest(wish));
    const request = makeRequest(wish);
    request.headers.set('x-baci-storefront-slug', 'unknown-store');
    let response: Response | undefined;

    await vi.mocked(resolveAgenticChatTenant).withImplementation(
      async () => null,
      async () => {
        response = await POST(request);
      }
    );

    expect(expected.status).toBe(409);
    expect(response?.status).toBe(409);
    expect(await response?.json()).toEqual(await expected.json());
    expect(resolveAgenticChatTenant).not.toHaveBeenCalled();
  });

  it('rejects an invalid payload before returning the pre-opening notice', async () => {
    vi.setSystemTime(wishOpeningTime.getTime() - 1);

    const response = await POST(makeRequest({ messages: [] }));

    expect(response.status).toBe(400);
    expect(resolveAgenticChatTenant).not.toHaveBeenCalled();
  });

  it('accepts a wish at the December 25 Lagos boundary', async () => {
    vi.setSystemTime(wishOpeningTime);

    const response = await POST(makeRequest(wish));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('Ho ho ho!');
  });

  it('ends standard wishes at the January 1 Lagos boundary', async () => {
    vi.setSystemTime(new Date('2026-12-31T23:00:00.000Z'));

    const response = await POST(makeRequest(wish));

    expect(response.status).toBe(409);
    expect(generateText).not.toHaveBeenCalled();
  });
});

describe('Santa storefront authority while wishes are open', () => {
  beforeEach(async () => {
    vi.setSystemTime(wishOpeningTime);
    await useRealTenantLookup();
  });

  it('uses the server-configured tenant for catalog access and reply attestation', async () => {
    vi.mocked(getMerchantByIdentifierOrAlias).mockResolvedValueOnce(
      configuredMerchant
    );
    const request = makeRequest(wish);
    request.headers.set('host', 'shops.example');

    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toBe(
      'text/plain; charset=utf-8'
    );
    expect(response.headers.get(SANTA_MERCHANT_SLUG_HEADER)).toBe(
      configuredMerchant.slug
    );
    expect(getMerchantByIdentifierOrAlias).toHaveBeenCalledWith(
      configuredMerchant.slug
    );
    expect(getCachedSantaProducts).toHaveBeenCalledWith(
      configuredMerchant.id,
      true,
      'NGN'
    );
    expect(logSantaInteraction).toHaveBeenCalledWith(
      expect.objectContaining({
        tenant: expect.objectContaining({
          merchantId: configuredMerchant.id,
          merchantSlug: configuredMerchant.slug,
        }),
      })
    );
  });

  it('refuses a different host merchant despite the configured storefront hint', async () => {
    vi.mocked(getMerchantByIdentifierOrAlias).mockResolvedValueOnce({
      ...configuredMerchant,
      id: 'different-merchant-id',
      slug: 'other-shop',
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const response = await POST(
      makePrivateWish('other-shop.shops.example', configuredMerchant.slug)
    );

    await expectPublicRejection(response, 503, unavailableStorefront);
    expect(getMerchantByIdentifierOrAlias).toHaveBeenCalledExactlyOnceWith(
      'other-shop'
    );
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('returns the same public error when tenant lookup fails', async () => {
    vi.mocked(getMerchantByIdentifierOrAlias).mockRejectedValueOnce(
      new Error(testMarker)
    );
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const response = await POST(
      makePrivateWish('shops.example', configuredMerchant.slug)
    );

    await expectPublicRejection(response, 503, unavailableStorefront);
    expect(getMerchantByIdentifierOrAlias).toHaveBeenCalledExactlyOnceWith(
      configuredMerchant.slug
    );
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });
});

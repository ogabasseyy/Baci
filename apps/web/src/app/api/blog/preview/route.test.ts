// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BLOG_DRAFT_SESSION_COOKIE_NAME,
  mintMerchantBlogPreviewToken,
  verifyMerchantBlogDraftCookie,
} from '@/lib/blog-preview-token';
import { EDGE_DRAFT_COOKIE_NAME } from '@/lib/edge-override-proof';
import { verifyOriginForwardedCredentials } from '../../../../../../storefront-edge-platform/src/dispatch/request-overrides';

const mockRedirect = vi.fn();
const mockEnableDraft = vi.fn();
const outgoingCookies = new Map<string, string>();
const incomingCookies = new Map<string, string>();
const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_MERCHANT_ID = '99999999-9999-4999-8999-999999999999';
const SHARED_SECRET = 's'.repeat(32);
const BLOG_SECRET = 'blog-preview-secret-123';
let merchantBySlug: Record<string, string> = {};

vi.mock('next/navigation', () => ({
  redirect: (target: string) => {
    mockRedirect(target);
    throw new Error(`NEXT_REDIRECT: ${target}`);
  },
}));

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => {
      const val = incomingCookies.get(name);
      return val !== undefined ? { value: val } : undefined;
    },
    set: (name: string, value: string) => {
      outgoingCookies.set(name, value);
    },
  })),
  draftMode: vi.fn(async () => ({
    enable: () => {
      mockEnableDraft();
      outgoingCookies.set('__prerender_bypass', 'next-first-entry-bypass-id');
    },
  })),
}));

vi.mock('@/env', () => ({
  getBlogPreviewSecret: () => BLOG_SECRET,
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() => ({
    from: () => {
      let queriedSlug = '';
      const chain = {
        select: () => chain,
        eq: (_col: string, val: string) => {
          queriedSlug = val;
          return chain;
        },
        maybeSingle: async () => {
          const foundId = merchantBySlug[queriedSlug];
          return { data: foundId ? { id: foundId } : null, error: null };
        },
      };
      return chain;
    },
  })),
}));

import { GET } from './route';

describe('GET /api/blog/preview first-entry edge draft proof minting', () => {
  const originalEdgeSecret = process.env.STOREFRONT_EDGE_PROXY_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    incomingCookies.clear();
    outgoingCookies.clear();
    merchantBySlug = {
      'orbit-gadgets': MERCHANT_ID,
      'other-gadgets': OTHER_MERCHANT_ID,
    };
    process.env.STOREFRONT_EDGE_PROXY_SECRET = SHARED_SECRET;
  });

  afterEach(() => {
    if (originalEdgeSecret === undefined) {
      delete process.env.STOREFRONT_EDGE_PROXY_SECRET;
    } else {
      process.env.STOREFRONT_EDGE_PROXY_SECRET = originalEdgeSecret;
    }
  });

  it('mints a valid baci-edge-draft cookie on first entry for a merchant-scoped preview token and verifies in dispatch', async () => {
    const token = mintMerchantBlogPreviewToken({
      secret: BLOG_SECRET,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      postSlug: 'launch-day',
    });
    const req = new Request(
      `https://orbit-gadgets.usebaci.com/api/blog/preview?secret=${encodeURIComponent(token)}&slug=launch-day&merchantSlug=orbit-gadgets`,
      { headers: { 'x-baci-edge-proxy-token': SHARED_SECRET } }
    );

    await expect(GET(req)).rejects.toThrow('NEXT_REDIRECT: /blog/launch-day');
    expect(mockEnableDraft).toHaveBeenCalledTimes(1);
    expect(incomingCookies.size).toBe(0);

    const bypassVal = outgoingCookies.get('__prerender_bypass');
    const mintedProof = outgoingCookies.get(EDGE_DRAFT_COOKIE_NAME);
    const mintedBlogDraft = outgoingCookies.get(BLOG_DRAFT_SESSION_COOKIE_NAME);
    expect(bypassVal).toBe('next-first-entry-bypass-id');
    expect(mintedProof).toMatch(/^\d{10,12}\.[A-Za-z0-9_-]{43}$/);
    expect(
      verifyMerchantBlogDraftCookie({
        cookieValue: mintedBlogDraft,
        secret: BLOG_SECRET,
        expectedMerchantId: MERCHANT_ID,
        expectedMerchantSlug: 'orbit-gadgets',
      })
    ).toMatchObject({
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
    });
    expect(
      verifyMerchantBlogDraftCookie({
        cookieValue: mintedBlogDraft,
        secret: BLOG_SECRET,
        expectedMerchantSlug: 'other-gadgets',
      })
    ).toBeNull();

    const verified = await verifyOriginForwardedCredentials(
      new Headers({
        cookie: `__prerender_bypass=${bypassVal}; ${EDGE_DRAFT_COOKIE_NAME}=${mintedProof}`,
      }),
      MERCHANT_ID,
      SHARED_SECRET
    );
    expect(verified.hasDraftCookie).toBe(true);
    expect(verified.cookieHeader).toBe(`__prerender_bypass=${bypassVal}`);
  });

  it('rejects raw global secrets, cross-merchant token replay, and unresolved merchantSlugs before calling draft.enable()', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1. Raw global BLOG_PREVIEW_SECRET is rejected (must be merchant-scoped HMAC token)
    const rawSecretRes = await GET(
      new Request(
        `https://orbit-gadgets.usebaci.com/api/blog/preview?secret=${encodeURIComponent(BLOG_SECRET)}&slug=launch-day&merchantSlug=orbit-gadgets`
      )
    );
    expect(rawSecretRes.status).toBe(401);

    // 2. Valid token minted for orbit-gadgets cannot enable Draft Mode or mint baci-edge-draft for other-gadgets
    const orbitToken = mintMerchantBlogPreviewToken({
      secret: BLOG_SECRET,
      merchantId: MERCHANT_ID,
      merchantSlug: 'orbit-gadgets',
      postSlug: 'launch-day',
    });
    const crossMerchantRes = await GET(
      new Request(
        `https://other-gadgets.usebaci.com/api/blog/preview?secret=${encodeURIComponent(orbitToken)}&slug=launch-day&merchantSlug=other-gadgets`
      )
    );
    expect(crossMerchantRes.status).toBe(401);

    // 3. Unresolved merchantSlug returns 404 without enabling Draft Mode or minting baci-edge-draft
    const unknownMerchantToken = mintMerchantBlogPreviewToken({
      secret: BLOG_SECRET,
      merchantId: MERCHANT_ID,
      merchantSlug: 'missing-store',
      postSlug: 'launch-day',
    });
    const missingMerchantRes = await GET(
      new Request(
        `https://missing-store.usebaci.com/api/blog/preview?secret=${encodeURIComponent(unknownMerchantToken)}&slug=launch-day&merchantSlug=missing-store`
      )
    );
    expect(missingMerchantRes.status).toBe(404);
    expect(mockEnableDraft).not.toHaveBeenCalled();
    expect(outgoingCookies.size).toBe(0);

    const loggedText = JSON.stringify(errSpy.mock.calls);
    expect(loggedText).not.toContain(BLOG_SECRET);
    expect(loggedText).not.toContain(orbitToken);
    expect(loggedText).not.toContain('Snippet');
    errSpy.mockRestore();
  });
});

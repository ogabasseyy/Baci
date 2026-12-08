// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EDGE_DRAFT_COOKIE_NAME } from '@/lib/edge-override-proof';
import { verifyOriginForwardedCredentials } from '../../../../../../storefront-edge-platform/src/dispatch/request-overrides';

const mockRedirect = vi.fn();
const mockEnableDraft = vi.fn();
const outgoingCookies = new Map<string, string>();
const incomingCookies = new Map<string, string>();

vi.mock('next/navigation', () => ({
  redirect: (target: string) => {
    mockRedirect(target);
    throw new Error(`NEXT_REDIRECT: ${target}`);
  },
}));

// Simulates Next.js App Router first-entry draft.enable() where cookies().get()
// only sees incoming request cookies (empty on first entry) while draft.enable()
// and cookies().set() write to outgoing response cookies.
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
  getBlogPreviewSecret: () => 'blog-preview-secret-123',
}));

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const SHARED_SECRET = 's'.repeat(32);

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() => ({
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({
          data: { id: MERCHANT_ID },
          error: null,
        }),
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
    process.env.STOREFRONT_EDGE_PROXY_SECRET = SHARED_SECRET;
  });

  afterEach(() => {
    if (originalEdgeSecret === undefined) {
      delete process.env.STOREFRONT_EDGE_PROXY_SECRET;
    } else {
      process.env.STOREFRONT_EDGE_PROXY_SECRET = originalEdgeSecret;
    }
  });

  it('mints a valid baci-edge-draft cookie on first entry with zero pre-existing draft cookies and verifies in dispatch', async () => {
    const req = new Request(
      'https://orbit-gadgets.usebaci.com/api/blog/preview?secret=blog-preview-secret-123&slug=launch-day&merchantSlug=orbit-gadgets',
      {
        headers: {
          'x-baci-edge-proxy-token': SHARED_SECRET,
        },
      }
    );

    await expect(GET(req)).rejects.toThrow('NEXT_REDIRECT: /blog/launch-day');
    expect(mockEnableDraft).toHaveBeenCalledTimes(1);
    expect(incomingCookies.size).toBe(0);

    const bypassVal = outgoingCookies.get('__prerender_bypass');
    const mintedProof = outgoingCookies.get(EDGE_DRAFT_COOKIE_NAME);
    expect(bypassVal).toBe('next-first-entry-bypass-id');
    expect(mintedProof).toMatch(/^\d{10,12}\.[A-Za-z0-9_-]{43}$/);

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

  it('rejects mismatched tokens with 401 and never logs any secret prefix or substring', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const badReq = new Request(
      'https://orbit-gadgets.usebaci.com/api/blog/preview?secret=wrong-token-xyz&slug=launch-day&merchantSlug=orbit-gadgets'
    );
    const res = await GET(badReq);
    expect(res.status).toBe(401);
    const loggedText = JSON.stringify(errSpy.mock.calls);
    expect(loggedText).not.toContain('blog-preview-secret-123');
    expect(loggedText).not.toContain('blo...');
    expect(loggedText).not.toContain('wrong-token-xyz');
    expect(loggedText).not.toContain('wro...');
    expect(loggedText).not.toContain('Snippet');
    errSpy.mockRestore();
  });
});

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BLOG_DRAFT_SESSION_COOKIE_NAME,
  mintMerchantBlogDraftCookie,
  mintMerchantBlogPreviewToken,
} from '@/lib/blog-preview-token';

const BLOG_SECRET = 'blog-preview-cross-tenant-secret';
const MERCHANT_A_ID = '11111111-1111-4111-8111-111111111111';
const MERCHANT_B_ID = '22222222-2222-4222-8222-222222222222';

const cookieJar = new Map<string, string>();
let draftModeEnabled = false;
const mockGetResolvedBlogPost = vi.fn();

vi.mock('@/env', () => ({
  getBlogPreviewSecret: () => BLOG_SECRET,
}));

vi.mock('next/navigation', () => ({
  redirect: (target: string) => {
    throw new Error(`NEXT_REDIRECT: ${target}`);
  },
}));

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => {
      const v = cookieJar.get(name);
      return v !== undefined ? { value: v } : undefined;
    },
    set: (name: string, value: string) => {
      cookieJar.set(name, value);
    },
    delete: (name: string) => {
      cookieJar.delete(name);
    },
  })),
  draftMode: vi.fn(async () => ({
    isEnabled: draftModeEnabled,
    enable: () => {
      draftModeEnabled = true;
      cookieJar.set('__prerender_bypass', 'next-global-bypass');
    },
    disable: () => {
      draftModeEnabled = false;
      cookieJar.delete('__prerender_bypass');
    },
  })),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() => ({
    from: () => {
      let slugFilter = '';
      const chain = {
        select: () => chain,
        eq: (_col: string, val: string) => {
          slugFilter = val;
          return chain;
        },
        maybeSingle: async () => ({
          data:
            slugFilter === 'merchant-a'
              ? { id: MERCHANT_A_ID }
              : slugFilter === 'merchant-b'
                ? { id: MERCHANT_B_ID }
                : null,
          error: null,
        }),
      };
      return chain;
    },
  })),
}));

vi.mock('./get-resolved-blog-post', () => ({
  getResolvedBlogPost: (...args: unknown[]) => mockGetResolvedBlogPost(...args),
}));

import { GET as previewGet } from '@/app/api/blog/preview/route';
import { resolveBlogPostWithTenantDraftProof } from './resolve-verified-blog-draft';

describe('cross-merchant blog Draft Mode tenant isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cookieJar.clear();
    draftModeEnabled = false;
    mockGetResolvedBlogPost.mockImplementation(
      async (
        slugOrDomain: string,
        postSlug: string,
        includeDrafts: boolean
      ) => {
        if (
          (slugOrDomain === 'merchant-a' ||
            slugOrDomain === 'shop-a.example') &&
          postSlug === 'draft-a'
        ) {
          return includeDrafts
            ? {
                merchant: { id: MERCHANT_A_ID, slug: 'merchant-a' },
                post: { id: 'p-a', slug: 'draft-a', status: 'draft' },
                relatedPosts: [],
                relatedProducts: [],
              }
            : null;
        }
        if (
          (slugOrDomain === 'merchant-b' ||
            slugOrDomain === 'shop-b.example') &&
          postSlug === 'draft-b'
        ) {
          return includeDrafts
            ? {
                merchant: { id: MERCHANT_B_ID, slug: 'merchant-b' },
                post: { id: 'p-b', slug: 'draft-b', status: 'draft' },
                relatedPosts: [],
                relatedProducts: [],
              }
            : null;
        }
        return null;
      }
    );
  });

  it('mints a preview session for Merchant A, allows Merchant A drafts, and blocks Merchant B drafts (404/null) across slug and custom-domain routes', async () => {
    const tokenA = mintMerchantBlogPreviewToken({
      secret: BLOG_SECRET,
      merchantId: MERCHANT_A_ID,
      merchantSlug: 'merchant-a',
      postSlug: 'draft-a',
    });
    await expect(
      previewGet(
        new Request(
          `https://usebaci.com/api/blog/preview?secret=${encodeURIComponent(tokenA)}&slug=draft-a&merchantSlug=merchant-a`
        )
      )
    ).rejects.toThrow('NEXT_REDIRECT: /merchant-a/blog/draft-a');

    expect(draftModeEnabled).toBe(true);
    expect(cookieJar.has(BLOG_DRAFT_SESSION_COOKIE_NAME)).toBe(true);

    // 1. Merchant A's own draft renders in verified Draft Mode
    const ownDraft = await resolveBlogPostWithTenantDraftProof({
      slug: 'merchant-a',
      postSlug: 'draft-a',
      rawDraftEnabled: draftModeEnabled,
    });
    expect(ownDraft.isDraftMode).toBe(true);
    expect(ownDraft.data?.post.slug).toBe('draft-a');

    // 2. Merchant B's draft via slug route /merchant-b/blog/draft-b is rejected (includeDrafts=false -> null / 404)
    const victimSlugRes = await resolveBlogPostWithTenantDraftProof({
      slug: 'merchant-b',
      postSlug: 'draft-b',
      rawDraftEnabled: draftModeEnabled,
    });
    expect(victimSlugRes.isDraftMode).toBe(false);
    expect(victimSlugRes.data).toBeNull();
    expect(mockGetResolvedBlogPost).not.toHaveBeenCalledWith(
      'merchant-b',
      'draft-b',
      true
    );

    // 3. Merchant B's draft via custom-domain route shop-b.example/blog/draft-b is also rejected after tenant ID mismatch
    const victimDomainRes = await resolveBlogPostWithTenantDraftProof({
      slug: 'shop-b.example',
      postSlug: 'draft-b',
      rawDraftEnabled: draftModeEnabled,
    });
    expect(victimDomainRes.isDraftMode).toBe(false);
    expect(victimDomainRes.data).toBeNull();

    // 4. Raw __prerender_bypass without valid baci-blog-draft HMAC cookie never reads drafts
    cookieJar.set(
      BLOG_DRAFT_SESSION_COOKIE_NAME,
      mintMerchantBlogDraftCookie({
        secret: 'wrong-secret',
        merchantId: MERCHANT_A_ID,
        merchantSlug: 'merchant-a',
      })
    );
    const forgedProofRes = await resolveBlogPostWithTenantDraftProof({
      slug: 'merchant-a',
      postSlug: 'draft-a',
      rawDraftEnabled: true,
    });
    expect(forgedProofRes.isDraftMode).toBe(false);
    expect(forgedProofRes.data).toBeNull();
  });
});

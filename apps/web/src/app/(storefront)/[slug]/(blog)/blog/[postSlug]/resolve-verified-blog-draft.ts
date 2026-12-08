import { cookies } from 'next/headers';
import { getBlogPreviewSecret } from '@/env';
import {
  BLOG_DRAFT_SESSION_COOKIE_NAME,
  verifyMerchantBlogDraftCookie,
} from '@/lib/blog-preview-token';
import { isDomainIdentifier } from '@/lib/validation';
import { getResolvedBlogPost } from './get-resolved-blog-post';

/**
 * Enforces merchant-bound Draft Mode authorization before returning unpublished
 * blog posts. Next.js's `__prerender_bypass` cookie is origin-wide and does not
 * encode tenant identity; a valid HMAC-signed `baci-blog-draft` cookie matching
 * the resolved merchant's `(id, slug)` is required to read draft posts.
 */
export async function resolveBlogPostWithTenantDraftProof(options: {
  slug: string;
  postSlug: string;
  rawDraftEnabled: boolean;
}): Promise<{
  data: Awaited<ReturnType<typeof getResolvedBlogPost>>;
  isDraftMode: boolean;
}> {
  if (!options.rawDraftEnabled) {
    return {
      data: await getResolvedBlogPost(options.slug, options.postSlug, false),
      isDraftMode: false,
    };
  }

  const secret = getBlogPreviewSecret();
  const cookieStore = await cookies();
  const rawProof = cookieStore?.get?.(BLOG_DRAFT_SESSION_COOKIE_NAME)?.value;
  const verifiedProof = verifyMerchantBlogDraftCookie({
    cookieValue: rawProof,
    secret,
    expectedMerchantSlug: isDomainIdentifier(options.slug)
      ? undefined
      : options.slug,
  });

  if (!verifiedProof) {
    return {
      data: await getResolvedBlogPost(options.slug, options.postSlug, false),
      isDraftMode: false,
    };
  }

  const candidateData = await getResolvedBlogPost(
    options.slug,
    options.postSlug,
    true
  );
  if (!candidateData) {
    return { data: null, isDraftMode: false };
  }

  const resolvedMerchantId = candidateData.merchant.id.trim().toLowerCase();
  const resolvedMerchantSlug = candidateData.merchant.slug.trim().toLowerCase();
  if (
    resolvedMerchantId !== verifiedProof.merchantId ||
    resolvedMerchantSlug !== verifiedProof.merchantSlug
  ) {
    return {
      data: await getResolvedBlogPost(options.slug, options.postSlug, false),
      isDraftMode: false,
    };
  }

  return { data: candidateData, isDraftMode: true };
}

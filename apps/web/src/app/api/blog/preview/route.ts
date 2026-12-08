import { cookies, draftMode } from 'next/headers';
import { redirect } from 'next/navigation';
import { getBlogPreviewSecret } from '@/env';
import {
  BLOG_DRAFT_SESSION_COOKIE_NAME,
  BLOG_DRAFT_SESSION_TTL_SECONDS,
  mintMerchantBlogDraftCookie,
  parseUnexpiredBlogPreviewToken,
  verifyMerchantBlogPreviewToken,
} from '@/lib/blog-preview-token';
import { setEdgeDraftOverrideProofOnCookieStore } from '@/lib/edge-override-proof';
import { hasVerifiedEdgeProxyToken } from '@/lib/proxy/edge-proxy-auth';
import { createClient } from '@/lib/supabase/server';

/**
 * Preview API Route
 * Verifies a merchant-scoped HMAC blog-preview token and resolves the target
 * merchant before enabling Next.js Draft Mode or minting `baci-edge-draft`.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const secret = searchParams.get('secret');
  const slug = searchParams.get('slug')?.trim() ?? '';
  const rawMerchantSlug = searchParams.get('merchantSlug') ?? '';
  const normalizedMerchantSlug = rawMerchantSlug.trim().toLowerCase();

  const expectedSecret = getBlogPreviewSecret();
  if (!secret || !expectedSecret || !parseUnexpiredBlogPreviewToken(secret)) {
    console.error('Blog Preview Token Invalid:', {
      receivedLength: secret?.length ?? 0,
      hasExpectedSecret: Boolean(expectedSecret),
    });
    return new Response('Invalid token', { status: 401 });
  }

  if (!slug || !normalizedMerchantSlug) {
    return new Response('Missing parameters', { status: 400 });
  }

  const cookieStore = await cookies();
  const supabase = createClient(cookieStore);
  const merchantRes = await supabase
    .from('merchants')
    .select('id')
    .eq('slug', normalizedMerchantSlug)
    .maybeSingle();
  if (merchantRes.error) {
    return new Response('Merchant lookup failed', { status: 502 });
  }
  const merchantId =
    typeof merchantRes.data?.id === 'string' ? merchantRes.data.id : null;
  if (!merchantId) {
    return new Response('Merchant not found', { status: 404 });
  }

  if (
    !verifyMerchantBlogPreviewToken({
      token: secret,
      secret: expectedSecret,
      merchantId,
      merchantSlug: normalizedMerchantSlug,
      postSlug: slug,
    })
  ) {
    console.error('Blog Preview Token Merchant Mismatch:', {
      receivedLength: secret.length,
    });
    return new Response('Invalid token', { status: 401 });
  }

  const draft = await draftMode();
  draft.enable();

  cookieStore.set(
    BLOG_DRAFT_SESSION_COOKIE_NAME,
    mintMerchantBlogDraftCookie({
      secret: expectedSecret,
      merchantId,
      merchantSlug: normalizedMerchantSlug,
    }),
    {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: BLOG_DRAFT_SESSION_TTL_SECONDS,
    }
  );

  if ((process.env.STOREFRONT_EDGE_PROXY_SECRET?.trim().length ?? 0) >= 32) {
    setEdgeDraftOverrideProofOnCookieStore(cookieStore, merchantId);
  }

  const targetPath = hasVerifiedEdgeProxyToken(request)
    ? `/blog/${encodeURIComponent(slug)}`
    : `/${encodeURIComponent(rawMerchantSlug.trim())}/blog/${encodeURIComponent(slug)}`;
  // biome-ignore lint/suspicious/noExplicitAny: Next.js Typed Routes requires casting dynamic URLs
  redirect(targetPath as any);
}

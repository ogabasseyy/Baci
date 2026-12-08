import { cookies, draftMode } from 'next/headers';
import { redirect } from 'next/navigation';
import { getBlogPreviewSecret } from '@/env';
import { constantTimeEqual } from '@/lib/constant-time-equal';
import { setEdgeDraftOverrideProofOnCookieStore } from '@/lib/edge-override-proof';
import { hasVerifiedEdgeProxyToken } from '@/lib/proxy/edge-proxy-auth';
import { createClient } from '@/lib/supabase/server';

/**
 * Preview API Route
 * Enables Next.js Draft Mode for secure previewing of blog posts and mints
 * `baci-edge-draft` when `STOREFRONT_EDGE_PROXY_SECRET` is configured.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const secret = searchParams.get('secret');
  const slug = searchParams.get('slug');
  const merchantSlug = searchParams.get('merchantSlug');

  const expectedSecret = getBlogPreviewSecret();
  if (
    !secret ||
    !expectedSecret ||
    !constantTimeEqual(secret, expectedSecret)
  ) {
    console.error('Blog Preview Token Mismatch:', {
      receivedLength: secret?.length,
      expectedLength: getBlogPreviewSecret()?.length,
      receivedSnippet: secret ? `${secret.substring(0, 3)}...` : 'undefined',
      expectedSnippet: getBlogPreviewSecret()
        ? `${getBlogPreviewSecret().substring(0, 3)}...`
        : 'undefined',
    });
    return new Response('Invalid token', { status: 401 });
  }

  if (!slug || !merchantSlug) {
    return new Response('Missing parameters', { status: 400 });
  }

  const draft = await draftMode();
  draft.enable();

  if ((process.env.STOREFRONT_EDGE_PROXY_SECRET?.trim().length ?? 0) >= 32) {
    const cookieStore = await cookies();
    const supabase = createClient(cookieStore);
    const merchantRes = await supabase
      .from('merchants')
      .select('id')
      .eq('slug', merchantSlug.trim().toLowerCase())
      .maybeSingle();
    const merchantId =
      typeof merchantRes.data?.id === 'string' ? merchantRes.data.id : null;
    if (merchantId) {
      setEdgeDraftOverrideProofOnCookieStore(cookieStore, merchantId);
    }
  }

  const targetPath = hasVerifiedEdgeProxyToken(request)
    ? `/blog/${encodeURIComponent(slug)}`
    : `/${encodeURIComponent(merchantSlug)}/blog/${encodeURIComponent(slug)}`;
  // biome-ignore lint/suspicious/noExplicitAny: Next.js Typed Routes requires casting dynamic URLs
  redirect(targetPath as any);
}

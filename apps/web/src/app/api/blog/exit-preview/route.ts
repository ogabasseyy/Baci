import { cookies, draftMode } from 'next/headers';
import { redirect } from 'next/navigation';
import { sanitizeRelativeRedirectPath } from '@/lib/auth-redirect';
import { BLOG_DRAFT_SESSION_COOKIE_NAME } from '@/lib/blog-preview-token';
import { clearEdgeDraftOverrideProofOnCookieStore } from '@/lib/edge-override-proof';

/**
 * Exit Preview API Route
 * Disables Next.js Draft Mode, clears any `baci-edge-draft` proof cookie, and redirects.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawCallbackUrl = searchParams.get('callbackUrl');
  const callbackUrl = sanitizeRelativeRedirectPath(rawCallbackUrl, '/blog');

  const draft = await draftMode();
  draft.disable();
  const cookieStore = await cookies();
  cookieStore.delete?.(BLOG_DRAFT_SESSION_COOKIE_NAME);
  if ((process.env.STOREFRONT_EDGE_PROXY_SECRET?.trim().length ?? 0) >= 32) {
    clearEdgeDraftOverrideProofOnCookieStore(cookieStore);
  }

  // biome-ignore lint/suspicious/noExplicitAny: Next.js Typed Routes requires casting dynamic URLs
  redirect(callbackUrl as any);
}

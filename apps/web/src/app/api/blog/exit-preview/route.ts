import { cookies, draftMode } from 'next/headers';
import { redirect } from 'next/navigation';
import { sanitizeRelativeRedirectPath } from '@/lib/auth-redirect';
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
  if ((process.env.STOREFRONT_EDGE_PROXY_SECRET?.trim().length ?? 0) >= 32) {
    const cookieStore = await cookies();
    clearEdgeDraftOverrideProofOnCookieStore(cookieStore);
  }

  // biome-ignore lint/suspicious/noExplicitAny: Next.js Typed Routes requires casting dynamic URLs
  redirect(callbackUrl as any);
}

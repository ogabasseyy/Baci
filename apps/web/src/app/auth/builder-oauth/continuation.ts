import 'server-only';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { BuilderContinuation } from '@/schemas/builder-upstream-oauth';

export const continuationCookie = '__Host-baci-builder-continuation';
export const continuationCookieOptions = {
  path: '/',
  secure: true,
  httpOnly: true,
  sameSite: 'lax',
} as const;

export async function continueBuilderOAuth(continuation: BuilderContinuation) {
  (await cookies()).set(continuationCookie, JSON.stringify(continuation), {
    ...continuationCookieOptions,
    maxAge: 60,
  });
  // A same-origin result document ends the form navigation before the browser
  // starts a separate GET to the authorized external destination.
  redirect('/auth/builder-oauth/continue');
}

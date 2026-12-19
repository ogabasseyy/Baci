import { NextResponse } from 'next/server';
import { OGABASSEY_HOME_URL } from '@/config/ogabassey';
import { giftHandle } from '@/lib/share-earn';
import { isOgabasseyStaticTenant } from '../../ogabassey-static-params';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string; handle: string }> }
) {
  const { slug, handle } = await params;
  const code = giftHandle(`@${handle}`);
  if (!code || !isOgabasseyStaticTenant(slug))
    return new Response(null, { status: 404 });
  const response = NextResponse.redirect(OGABASSEY_HOME_URL, 303);
  response.headers.set('Cache-Control', 'private, no-store');
  response.cookies.set('oga_gift', code, {
    path: '/',
    maxAge: 86400,
    sameSite: 'lax',
    secure: true,
  });
  return response;
}

import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
import { loadStorefrontPayForMeRequest } from '@/lib/payments/pay-for-me-request';
import { getAuthenticatedUser } from '@/lib/supabase/mobile-auth';
import { createClient } from '@/lib/supabase/server';
import {
  payForMeMerchantSlugSchema,
  payForMeTokenParamSchema,
} from '@/schemas/pay-for-me';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token: rawToken } = await params;
  const parsedToken = payForMeTokenParamSchema.safeParse(rawToken);
  if (!parsedToken.success) {
    return NextResponse.json(
      { error: 'Payment request not found' },
      { status: 404 }
    );
  }

  const parsedSlug = payForMeMerchantSlugSchema.safeParse(
    request.nextUrl.searchParams.get('merchant_slug') ?? ''
  );
  if (!parsedSlug.success) {
    return NextResponse.json(
      { error: 'merchant_slug is required' },
      { status: 400 }
    );
  }

  // Forward mobile Bearer tokens when present so auth.uid() resolves inside
  // get_storefront_pay_for_me_request (enabling oxygen_claimed_by_me resume).
  let supabase: ReturnType<typeof createClient>;
  if (request.headers.get('authorization')?.match(/^bearer\s+.+$/i)) {
    const auth = await getAuthenticatedUser(request);
    if (auth?.supabase) {
      supabase = auth.supabase;
    } else {
      const cookieStore = await cookies();
      supabase = createClient(cookieStore);
    }
  } else {
    const cookieStore = await cookies();
    supabase = createClient(cookieStore);
  }

  const payload = await loadStorefrontPayForMeRequest({
    supabase,
    merchantSlug: parsedSlug.data,
    token: parsedToken.data,
  });

  if (!payload) {
    return NextResponse.json(
      { error: 'Payment request not found' },
      { status: 404 }
    );
  }

  return NextResponse.json(payload, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

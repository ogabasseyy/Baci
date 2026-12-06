import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
import { loadStorefrontPayForMeRequest } from '@/lib/payments/pay-for-me-request';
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

  const cookieStore = await cookies();
  const supabase = createClient(cookieStore);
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

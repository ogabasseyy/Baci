import { NextResponse } from 'next/server';
import { JumiaApiError } from '@/lib/jumia/helpers';

function logTokenExchangeFailure(error: unknown) {
  const safeError =
    error instanceof JumiaApiError
      ? { message: error.message, status: error.status }
      : error instanceof Error
        ? { message: error.message }
        : { message: String(error) };
  console.error('[Jumia Exchange] Token exchange failed:', safeError);
}

function success(newShopIds: string[], isFallbackShop: boolean) {
  if (isFallbackShop && newShopIds.length === 0) {
    return NextResponse.json({
      success: false,
      incomplete: true,
      message:
        'Connected but no active shops discovered. Please check your Jumia Vendor Center.',
      shops: [],
    });
  }

  return NextResponse.json({
    success: true,
    shops: newShopIds,
  });
}

export const jumiaOAuthExchangeResponses = {
  logTokenExchangeFailure,
  success,
};

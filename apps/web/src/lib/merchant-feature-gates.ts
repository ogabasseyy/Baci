import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import {
  type MerchantFeatureGate,
  merchantHasFeature,
} from './merchant-has-feature';

export type { MerchantFeatureGate } from './merchant-has-feature';
export { merchantHasFeature } from './merchant-has-feature';

export const FREE_PRODUCT_LIMIT = 10;

const FEATURE_MESSAGES: Record<MerchantFeatureGate, string> = {
  custom_domain: 'Custom domains require Baci Starter or higher',
  edge_anonymous_cart: 'Edge anonymous cart is not enabled for this store',
  growth_integrations: 'Growth integrations require Baci Pro',
  marketplace_sync: 'Marketplace sync requires Baci Pro',
  multi_branch: 'Multi-branch support requires Baci Pro',
  shared_cart: 'Shared cart is not enabled for this store',
  shared_cart_accounts: 'Cart account linking is not enabled for this store',
  shared_cart_realtime:
    'Shared cart live updates are not enabled for this store',
  unlimited_products:
    'Your current plan is limited to 10 products. Upgrade to Baci Pro for unlimited products.',
};
export const MERCHANT_FEATURE_GATE_SELECT =
  'id, plan_tier, plan_expires_at, premium_features';

export async function getMerchantFeatureAccess(
  supabase: SupabaseClient,
  merchantId: string,
  feature: MerchantFeatureGate
) {
  const { data: merchant, error } = await supabase
    .from('merchants')
    .select(MERCHANT_FEATURE_GATE_SELECT)
    .eq('id', merchantId)
    .single();

  if (error || !merchant) {
    return { allowed: false, error };
  }

  return {
    allowed: merchantHasFeature(merchant, feature),
    error: null,
  };
}

export async function requireMerchantFeatureAccess(
  supabase: SupabaseClient,
  merchantId: string,
  feature: MerchantFeatureGate
): Promise<NextResponse | null> {
  const featureAccess = await getMerchantFeatureAccess(
    supabase,
    merchantId,
    feature
  );

  if (featureAccess.error) {
    console.error('Failed to verify merchant feature access:', {
      error: featureAccess.error,
      feature,
      merchantId,
    });
    return NextResponse.json(
      { error: 'Failed to verify merchant plan' },
      { status: 500 }
    );
  }

  if (!featureAccess.allowed) {
    return merchantFeatureUpgradeResponse(feature);
  }

  return null;
}

export function merchantFeatureUpgradeResponse(feature: MerchantFeatureGate) {
  return NextResponse.json(
    {
      code: 'requires_upgrade',
      error: FEATURE_MESSAGES[feature],
    },
    { status: 402 }
  );
}

export function isPlanUpgradeDbError(
  error:
    | {
        code?: string | null;
        details?: string | null;
        message?: string | null;
      }
    | null
    | undefined
): boolean {
  if (!error) return false;
  if (error.code === 'requires_upgrade') return true;
  if (typeof error.message === 'string') {
    const trimmed = error.message.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as { code?: unknown };
        if (parsed.code === 'requires_upgrade') return true;
      } catch {
        // Ignore non-JSON messages
      }
    }
  }
  return false;
}

export async function requireProductCreationAccess(
  supabase: SupabaseClient,
  merchantId: string,
  additionalCount = 1
): Promise<NextResponse | null> {
  const featureAccess = await getMerchantFeatureAccess(
    supabase,
    merchantId,
    'unlimited_products'
  );

  if (featureAccess.error) {
    console.error('Failed to verify merchant product limit:', {
      error: featureAccess.error,
      merchantId,
    });
    return NextResponse.json(
      { error: 'Failed to verify merchant plan' },
      { status: 500 }
    );
  }

  if (featureAccess.allowed) {
    return null;
  }

  const { count, error } = await supabase
    .from('products')
    .select('id', { count: 'exact', head: true })
    .eq('merchant_id', merchantId)
    .neq('status', 'archived');

  if (error) {
    console.error('Failed to count merchant products:', {
      error,
      merchantId,
    });
    return NextResponse.json(
      { error: 'Failed to verify product limit' },
      { status: 500 }
    );
  }

  if ((count ?? 0) + Math.max(1, additionalCount) > FREE_PRODUCT_LIMIT) {
    return merchantFeatureUpgradeResponse('unlimited_products');
  }

  return null;
}

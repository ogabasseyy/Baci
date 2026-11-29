import type { SupabaseClient } from '@supabase/supabase-js';
import { vi } from 'vitest';

type QueryResult = {
  data: unknown;
  error: { message: string } | null;
  count?: number | null;
};

function query(result: QueryResult) {
  const builder = {
    eq: vi.fn(() => builder),
    maybeSingle: vi.fn().mockResolvedValue(result),
    select: vi.fn(() => builder),
  };

  // Supabase query builders are intentionally thenable so awaited count queries resolve.
  Object.defineProperty(builder, 'then', {
    value: (resolve: (value: QueryResult) => unknown) =>
      Promise.resolve(result).then(resolve),
  });

  return builder;
}

export function createLaunchReadinessTestClient(
  options: {
    merchantError?: { message: string } | null;
    paymentError?: { message: string } | null;
    activeProductError?: { message: string } | null;
    totalProductError?: { message: string } | null;
    paystackError?: { message: string } | null;
    identityError?: { message: string } | null;
    country?: string;
    korapayEnabled?: boolean;
    payoutCurrency?: string;
    activeProductCount?: number;
    totalProductCount?: number;
    paystackEnabled?: boolean;
    payOnDeliveryEnabled?: boolean | null;
  } = {}
) {
  const merchants = query({
    data: {
      bank_account_number: '0001112223',
      bank_code: '044',
      country: options.country ?? 'NG',
      email: 'owner@example.com',
      payout_currency: options.payoutCurrency ?? 'NGN',
      phone: null,
      slug: 'merchant-one',
      support_email: null,
      support_phone: null,
    },
    error: options.merchantError ?? null,
  });
  const settings = query({
    data: {
      korapay_enabled: options.korapayEnabled ?? false,
      pay_on_delivery_enabled:
        options.payOnDeliveryEnabled === undefined
          ? false
          : options.payOnDeliveryEnabled,
      paystack_enabled: options.paystackEnabled ?? true,
    },
    error: options.paymentError ?? null,
  });
  const activeProducts = query({
    count: options.activeProductCount ?? 1,
    data: null,
    error: options.activeProductError ?? null,
  });
  const totalProducts = query({
    count: options.totalProductCount ?? 3,
    data: null,
    error: options.totalProductError ?? null,
  });
  const productQueries = [activeProducts, totalProducts];
  const supabase = {
    from: vi.fn((table: string) => {
      if (table === 'merchants') return merchants;
      if (table === 'merchant_feature_settings') return settings;
      if (table === 'products') {
        const next = productQueries.shift();
        if (!next) throw new Error('Unexpected product query');
        return next;
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
    rpc: vi.fn((name: string) => {
      if (name === 'get_merchant_paystack_subaccount_configured') {
        return Promise.resolve({
          data: true,
          error: options.paystackError ?? null,
        });
      }
      if (name === 'get_merchant_identity_verified') {
        return Promise.resolve({
          data: true,
          error: options.identityError ?? null,
        });
      }
      throw new Error(`Unexpected RPC: ${name}`);
    }),
  } as unknown as SupabaseClient;

  return { activeProducts, merchants, settings, supabase, totalProducts };
}

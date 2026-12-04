import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { vi } from 'vitest';
import type { PaystackDvaAssignment } from '@/lib/payments/reserve-paystack-dva-assignment';
import type * as PaystackModule from '@/lib/paystack';
import type * as PartnerProfilesModule from './partner-profiles';

vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: async () => ({
    user: { id: '7a100000-0000-4000-8000-000000000101' },
    supabase: createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
      process.env.BACI_PARTNER_LIFECYCLE_STAFF_JWT ?? ''
    ),
  }),
  getMerchantIdForApiUser: async () => creditMerchantId,
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: async () => ({ valid: true }),
}));
vi.mock('@/lib/paystack', async (importOriginal) => ({
  ...(await importOriginal<typeof PaystackModule>()),
  generatePaymentAccount: async () => ({
    success: true,
    data: {
      account_number: '0000000011',
      account_name: 'Fixture invoice',
      bank_name: 'Fixture Bank',
    },
  }),
}));
// Substitute the provider reservation boundary and persist a synthetic account
// for the real matcher to read through the same relational query.
vi.mock('@/lib/payments/persist-paystack-dva-assignment', () => ({
  persistPaystackDvaAssignment: async (
    supabase: SupabaseClient,
    assignment: PaystackDvaAssignment
  ) => {
    const { error } = await supabase.from('order_payment_accounts').insert({
      order_id: assignment.orderId,
      provider: 'paystack',
      account_number: assignment.accountNumber,
      assignment_customer_email: assignment.customerEmail,
      assignment_customer_email_source: 'verified',
      expires_at: assignment.expiresAt,
    });
    if (error) throw new Error(error.message);
    return null;
  },
}));
vi.mock('./partner-profiles', async (importOriginal) => {
  const { getPartnerProfiles } =
    await importOriginal<typeof PartnerProfilesModule>();
  const profile = getPartnerProfiles().find(
    ({ id }) => id === 'crossrem-ogabassey'
  );
  if (!profile) throw new Error('CrossRem partner profile is missing');
  // Preserve the production connection and merchant binding. The real RPC
  // must accept this pair, so the lifecycle test detects SQL allowlist drift.
  const listings = [
    {
      listing_id: 'fixture-new-phone',
      product_id: '7a100000-0000-4000-8000-000000000011',
      variant_id: null,
      offer_id: null,
      title: 'Fixture new phone',
      image_url: 'https://example.invalid/phone.jpg',
      product_url: 'https://example.invalid/phone',
      product_type: null,
      brand: null,
      condition: 'new',
      condition_label: 'New',
      availability: 'in_stock',
      price_minor: 10600,
      base_price_minor: 10000,
      protection_included: false,
    },
  ];
  return {
    getPartnerProfiles: () => [
      {
        ...profile,
        credentials: [
          { token: tokens.creditQuote, scopes: ['quotes:write'] },
          {
            token: tokens.creditOrder,
            scopes: ['orders:write', 'orders:read'],
          },
        ],
        loadCatalog: async () => ({
          listings: listings.map((listing) => ({
            ...listing,
            product_id: '7a100000-0000-4000-8000-000000000061',
          })),
          stockByListing: new Map([['fixture-new-phone', 10]]),
        }),
        delivery: {
          carrier: 'GIGL',
          validityMs: 600_000,
          settlementBasis: 'base_plus_delivery',
          shipOnCredit: true,
        },
      },
      {
        id: 'fixture-api-other-connection',
        merchantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        credentials: [{ token: tokens.other, scopes: ['orders:read'] }],
      },
    ],
  };
});
const creditMerchantId = '6b5cb8a4-5575-456c-b936-8cdfae30db74';
export const tokens = {
  creditQuote: 'fixture-crossrem-lifecycle-quote-token-000001',
  creditOrder: 'fixture-crossrem-lifecycle-order-token-000001',
  other: 'fixture-merchant-lifecycle-other-token-00000001',
};

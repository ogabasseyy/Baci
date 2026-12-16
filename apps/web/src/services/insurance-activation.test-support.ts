import type { SupabaseClient } from '@supabase/supabase-js';
import { vi } from 'vitest';

export const ORDER_ID = '11111111-1111-4111-8111-111111111111';
export const ITEM_ID = '22222222-2222-4222-8222-222222222222';
export const PRODUCT_ID = '33333333-3333-4333-8333-333333333333';
export const POLICY_ID = '44444444-4444-4444-8444-444444444444';

export const validJpegBytes = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);

export function makeUploadedPhoto(filename = 'phone.jpg') {
  return {
    blob: new Blob([validJpegBytes], { type: 'image/jpeg' }),
    filename,
  };
}

export const iphoneProduct = {
  id: PRODUCT_ID,
  name: 'iPhone 16 Pro Max',
  brand: 'Apple',
  category: 'Smartphones',
  color: 'Black',
  images: [],
};

export const macbookProduct = {
  id: PRODUCT_ID,
  name: 'MacBook Air M3',
  brand: 'Apple',
  category: 'Laptops',
  color: 'Silver',
  images: [],
};

export const deliveredOrder = {
  id: ORDER_ID,
  merchant_id: 'merch-1',
  customer_id: 'cust-1',
  customer_name: 'Chidi Okafor',
  customer_email: 'chidi@example.com',
  customer_phone: '08012345678',
  shipping_address: { address: '12 Victoria Island, Lagos' },
  fulfillment_details: {
    imei: '356938035643809',
    serialNumber: 'SN-ORDER-999',
  },
  payment_status: 'paid',
  shipping_status: 'delivered',
  delivered_at: '2026-12-01T10:00:00Z',
  created_at: '2026-11-29T10:00:00Z',
  order_items: [
    {
      id: ITEM_ID,
      product_id: PRODUCT_ID,
      name: 'iPhone 16 Pro Max',
      variant_name: 'Black Titanium',
      has_assurance: true,
      assurance_fee: 90_000,
      price: 1_800_000,
      quantity: 1,
      image_url: 'https://cdn.ogabassey.com/iphone16.jpg',
      fulfillment_data: null,
    },
  ],
};

export function createSupabaseMock(options: {
  order?: Record<string, unknown> | null;
  product?: Record<string, unknown> | null;
  policyRow?: Record<string, unknown> | null;
  claimResult?: Record<string, unknown>;
}) {
  const rpcMock = vi.fn((fnName: string) => {
    if (fnName === 'verify_insurance_activation_proof_ready') {
      return Promise.resolve({ data: true, error: null });
    }
    if (fnName === 'claim_customer_insurance_activation') {
      return Promise.resolve({
        data: options.claimResult ?? {
          already_exists: false,
          policy_id: POLICY_ID,
          status: 'processing',
          mycover_reference_id: `baci-act-${ORDER_ID}-${ITEM_ID}`,
          mycover_request_id: null,
          inspection_link: null,
          claim_link: null,
        },
        error: null,
      });
    }
    if (fnName === 'finalize_customer_insurance_activation') {
      return Promise.resolve({ data: true, error: null });
    }
    return Promise.resolve({ data: null, error: null });
  });

  const fromMock = vi.fn((table: string) => {
    if (table === 'orders') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({
                data: options.order ?? null,
                error: null,
              }),
          }),
        }),
      };
    }
    if (table === 'products') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({
                data: options.product ?? null,
                error: null,
              }),
          }),
        }),
      };
    }
    if (table === 'order_insurance_policies') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({
                data: options.policyRow ?? {
                  mycover_policy_number: 'MCA-POL-001',
                  inspection_link: 'https://inspect.mycover.ai/1',
                  claim_link: 'https://claim.mycover.ai/1',
                  activation_failure_reason: null,
                },
                error: null,
              }),
          }),
        }),
      };
    }
    return {};
  });

  return {
    supabase: { from: fromMock, rpc: rpcMock } as unknown as SupabaseClient,
    rpcMock,
  };
}

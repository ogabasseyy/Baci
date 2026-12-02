import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { prepareCartCheckout } from './checkout-transition';

const CART_ID = '00000000-0000-4000-8000-000000000001';
const MERCHANT_ID = '00000000-0000-4000-8000-000000000002';
const SESSION_ID = '00000000-0000-4000-8000-000000000003';
const LINE_ID = '00000000-0000-4000-8000-000000000010';
const PRODUCT_ID = '00000000-0000-4000-8000-000000000020';

describe('prepareCartCheckout subset checkout', () => {
  it('calls commerce_cart_prepare_checkout_subset when selectedLineIds are provided', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        ok: true,
        replayed: false,
        sessionReused: false,
        sessionExpiresAt: '2026-12-01T22:00:00Z',
        databaseNow: '2026-12-01T21:30:00Z',
        grantExpiresAt: '2026-12-08T21:30:00Z',
        snapshot: {
          checkoutSessionId: SESSION_ID,
          generation: 1,
          cartVersion: 2,
          cartId: CART_ID,
          merchantId: MERCHANT_ID,
          lines: [
            {
              id: LINE_ID,
              productId: PRODUCT_ID,
              variantId: null,
              condition: null,
              options: {},
              quantity: 1,
              negotiatedUnitPriceMinor: null,
              negotiationStatus: null,
              negotiationInvalidated: false,
              voucherToken: null,
              voucherAwardId: null,
              hasAssurance: false,
              assuranceRate: null,
              lastUnitPriceMinor: 32000000,
              validatedUnitPriceMinor: 32000000,
              effectiveUnitPriceMinor: 32000000,
              priceChanged: false,
              available: true,
              unavailableReason: null,
              stockQty: 5,
              manageStock: true,
            },
          ],
          estimates: {
            subtotalMinor: 32000000,
            currency: 'NGN',
            lineCount: 1,
            unavailableCount: 0,
          },
        },
      },
      error: null,
    });

    const result = await prepareCartCheckout(
      {
        client: { rpc } as unknown as SupabaseClient,
        principal: {
          scope: 'session',
          cartId: CART_ID,
          grantId: 'grant-1',
          merchantId: MERCHANT_ID,
          principalId: 'principal-1',
          allowedOperations: ['add'],
          expiresAt: '2026-12-08T21:30:00Z',
        },
      },
      {
        cartId: CART_ID,
        expectedVersion: 2,
        operationId: 'op-subset-1',
        selectedLineIds: [LINE_ID],
      }
    );

    expect(result.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith('commerce_cart_prepare_checkout_subset', {
      p_cart_id: CART_ID,
      p_expected_version: 2,
      p_operation_id: 'op-subset-1',
      p_selected_line_ids: [LINE_ID],
    });
  });
});

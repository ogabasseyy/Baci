import { describe, expect, it } from 'vitest';
import {
  storefrontGuestInvoiceParamsSchema,
  storefrontGuestInvoiceQuerySchema,
} from './storefront-guest-invoice';

describe('storefrontGuestInvoiceParamsSchema', () => {
  it('accepts a valid order UUID', () => {
    const parsed = storefrontGuestInvoiceParamsSchema.safeParse({
      id: '11111111-1111-4111-8111-111111111111',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a non-UUID order ID', () => {
    const parsed = storefrontGuestInvoiceParamsSchema.safeParse({
      id: 'not-a-uuid',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('storefrontGuestInvoiceQuerySchema', () => {
  it('accepts and trims valid merchant_slug and token values', () => {
    const parsed = storefrontGuestInvoiceQuerySchema.safeParse({
      merchant_slug: '  ogabassey  ',
      token: '  track-token-123  ',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({
        merchant_slug: 'ogabassey',
        token: 'track-token-123',
      });
    }
  });

  it('rejects blank merchant_slug or blank token', () => {
    expect(
      storefrontGuestInvoiceQuerySchema.safeParse({
        merchant_slug: '   ',
        token: 'track-token-123',
      }).success
    ).toBe(false);

    expect(
      storefrontGuestInvoiceQuerySchema.safeParse({
        merchant_slug: 'ogabassey',
        token: '   ',
      }).success
    ).toBe(false);
  });
});

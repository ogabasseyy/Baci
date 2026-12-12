import { describe, expect, it } from 'vitest';
import type { CartLine, CartSnapshot } from './types';
import { findUnchangedCartLine } from './unchanged-line';

const line: CartLine = {
  id: 'santa-line',
  item: { productId: 'phone', options: { color: 'black', storage: '128 GB' } },
  quantity: 1,
  unitPriceMinor: 9800,
  catalogUnitPriceMinor: 10000,
  lineTotalMinor: 9800,
  negotiatedUnitPriceMinor: 9800,
  negotiationStatus: 'accepted',
};
const receipt: CartSnapshot = {
  cartId: 'cart-a',
  merchantId: 'merchant-a',
  currency: 'NGN',
  state: 'active',
  version: 3,
  lines: [line],
  subtotalMinor: 9800,
  totalMinor: 9800,
  estimatedTotals: false,
  expiresAt: '2026-12-26T12:00:00Z',
};

describe('findUnchangedCartLine', () => {
  it('keeps ownership after unrelated edits and normalized option ordering', () => {
    const sameLine = {
      ...line,
      item: { ...line.item, options: { storage: '128 GB', color: 'black' } },
    };
    const latest = {
      ...receipt,
      version: 4,
      lines: [sameLine, { ...line, id: 'another-line' }],
    };

    expect(findUnchangedCartLine(latest, receipt, line)).toBe(sameLine);
  });

  it.each<Partial<CartSnapshot>>([
    { cartId: 'cart-b' },
    { merchantId: 'merchant-b' },
    { currency: 'USD' },
    { state: 'checkout' },
    { checkoutSessionId: 'checkout-a' },
    { lines: [] },
    { lines: [line, line] },
  ])('rejects changed cart scope or ambiguous ownership (%o)', (patch) => {
    expect(findUnchangedCartLine({ ...receipt, ...patch }, receipt, line)).toBe(
      undefined
    );
  });

  it.each<Partial<CartLine>>([
    { id: 'different-line' },
    { item: { productId: 'different-phone' } },
    { quantity: 2 },
    { unitPriceMinor: 9900 },
    { catalogUnitPriceMinor: 10100 },
    { lineTotalMinor: 9900 },
    { negotiatedUnitPriceMinor: 9900 },
    { negotiationStatus: 'pending' },
    { voucherToken: 'voucher-a' },
    { voucherAwardId: 'award-a' },
    { hasAssurance: true },
    { assuranceRate: 0.05 },
    { isSantaOffer: true },
    { santaOperationId: 'other-operation' },
  ])('preserves an edited line (%o)', (patch) => {
    expect(
      findUnchangedCartLine(
        { ...receipt, lines: [{ ...line, ...patch }] },
        receipt,
        line
      )
    ).toBeUndefined();
  });
});

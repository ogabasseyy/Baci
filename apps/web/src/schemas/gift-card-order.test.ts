import { expect, it } from 'vitest';
import {
  giftCardOrderIdSchema,
  giftCardOrderSchema,
  giftCardVoucherEvidenceSchema,
} from './gift-card-order';

const order = {
  product_id: '2844',
  amount_kobo: '1673573',
  status: 'processing',
  created_at: '2026-12-12T01:17:42+00:00',
};

it('validates the order identifier and the buyer-safe order projection', () => {
  expect(
    giftCardOrderIdSchema.safeParse('50000000-0000-4000-8000-000000000001')
      .success
  ).toBe(true);
  expect(giftCardOrderIdSchema.safeParse('not-an-order').success).toBe(false);
  expect(
    giftCardOrderSchema.parse({ ...order, provider_order_id: 'internal' })
  ).toEqual({
    ...order,
    amount_kobo: 1673573,
  });
});

it.each([
  { product_id: 2844 },
  { amount_kobo: 0 },
  { amount_kobo: 100.5 },
  { status: 'submitted' },
  { created_at: 'yesterday' },
])('rejects an invalid buyer order projection', (fields) => {
  expect(giftCardOrderSchema.safeParse({ ...order, ...fields }).success).toBe(
    false
  );
});

it('requires encrypted evidence in the voucher projection', () => {
  expect(
    giftCardVoucherEvidenceSchema.safeParse({ sealed_replay: 'sealed' }).success
  ).toBe(true);
  expect(
    giftCardVoucherEvidenceSchema.safeParse({ sealed_replay: null }).success
  ).toBe(false);
  expect(
    giftCardVoucherEvidenceSchema.safeParse({ replay: 'plaintext' }).success
  ).toBe(false);
});

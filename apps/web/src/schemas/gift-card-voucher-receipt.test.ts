import { expect, it } from 'vitest';
import { giftCardVoucherReceiptSchema } from './gift-card-voucher-receipt';

it('accepts a tagged voucher and drops other supplier fields', () => {
  expect(
    giftCardVoucherReceiptSchema.parse({
      voucher_code: 'FAKE-0123-ABCD',
      internal: 'not for the buyer',
    })
  ).toEqual({ voucher_code: 'FAKE-0123-ABCD' });
});

it.each([
  {},
  { voucher_code: 123456 },
  { voucher_code: 'SHORT' },
  { voucher_code: 'WITH A SPACE' },
  { voucher_code: 'A'.repeat(65) },
])('withholds invalid structured receipts', (receipt) => {
  expect(giftCardVoucherReceiptSchema.safeParse(receipt).success).toBe(false);
});

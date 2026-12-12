import { expect, it } from 'vitest';
import { readGiftCardVoucher, sealGiftCardReplay } from './voucher-evidence';

const key = 'a'.repeat(64);
const orderId = 'test-order';
const code = 'FAKE0CODE123';

it.each([
  `${code}\n SN`,
  JSON.stringify({ voucher_code: code }),
])('reads a voucher from an authenticated receipt for the saved order', (replay) => {
  const sealed = sealGiftCardReplay(replay, orderId, key);
  expect(sealed).not.toContain(code);
  expect(readGiftCardVoucher(sealed, orderId, key)).toBe(code);
});

it('rejects invalid keys, mismatched orders and malformed encrypted receipts', () => {
  const sealed = sealGiftCardReplay(`${code}\n SN`, orderId, key);
  expect(readGiftCardVoucher(sealed, 'another-order', key)).toBeUndefined();
  expect(readGiftCardVoucher(sealed, orderId, 'b'.repeat(64))).toBeUndefined();
  expect(readGiftCardVoucher(sealed, orderId, undefined)).toBeUndefined();
  expect(readGiftCardVoucher(sealed, orderId, 'invalid')).toBeUndefined();
  expect(readGiftCardVoucher(`${sealed}.extra`, orderId, key)).toBeUndefined();
  expect(
    readGiftCardVoucher(sealed.replace(/^v1\./, 'v2.'), orderId, key)
  ).toBeUndefined();
  expect(
    readGiftCardVoucher('v1.invalid.tag.bytes', orderId, key)
  ).toBeUndefined();
});

it.each([
  code,
  JSON.stringify({ code }),
  JSON.stringify({ voucher_code: 'invalid code!' }),
])('withholds unrecognized and malformed receipt contents', (replay) => {
  expect(
    readGiftCardVoucher(sealGiftCardReplay(replay, orderId, key), orderId, key)
  ).toBeUndefined();
});

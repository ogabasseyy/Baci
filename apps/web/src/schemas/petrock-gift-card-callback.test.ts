import { expect, it } from 'vitest';
import { petrockGiftCardCallbackContract } from './petrock-gift-card-callback';

const feedback = {
  reference_id: 'e7d31ac0-c996-4a22-a362-fc9ba7177731',
  order_id: 'supplier_1',
  status: 'rejected',
};

it('only keeps the supplier and merchant IDs and terminal status', () => {
  expect(
    petrockGiftCardCallbackContract.payload.parse({
      ...feedback,
      replay: 'untrusted',
    })
  ).toEqual({ ...feedback, status: 'reject' });
  expect(
    petrockGiftCardCallbackContract.payload.safeParse({
      ...feedback,
      status: 'accepted',
    }).success
  ).toBe(false);
  expect(
    petrockGiftCardCallbackContract.payload.safeParse({
      ...feedback,
      reference_id: 'unbound',
    }).success
  ).toBe(false);
  expect(
    petrockGiftCardCallbackContract.payload.safeParse({
      ...feedback,
      order_id: 'a'.repeat(128),
    }).success
  ).toBe(true);
  expect(
    petrockGiftCardCallbackContract.payload.safeParse({
      ...feedback,
      order_id: 'a'.repeat(129),
    }).success
  ).toBe(false);
});

it('requires a 64-character lowercase hexadecimal callback token', () => {
  expect(
    petrockGiftCardCallbackContract.token.safeParse('a'.repeat(64)).success
  ).toBe(true);
  expect(
    petrockGiftCardCallbackContract.token.safeParse('a'.repeat(63)).success
  ).toBe(false);
  expect(
    petrockGiftCardCallbackContract.token.safeParse('Z'.repeat(64)).success
  ).toBe(false);
});

it('normalizes positive safe integer provider IDs without rounding', () => {
  expect(
    petrockGiftCardCallbackContract.payload.parse({
      ...feedback,
      order_id: 123456,
    }).order_id
  ).toBe('123456');
  for (const order_id of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(
      petrockGiftCardCallbackContract.payload.safeParse({
        ...feedback,
        order_id,
      }).success
    ).toBe(false);
  }
});

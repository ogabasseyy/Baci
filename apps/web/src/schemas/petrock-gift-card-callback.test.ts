import { expect, it } from 'vitest';
import {
  petrockGiftCardCallbackSchema,
  petrockGiftCardCallbackTokenSchema,
} from './petrock-gift-card-callback';

const feedback = {
  reference_id: 'e7d31ac0-c996-4a22-a362-fc9ba7177731',
  order_id: 'supplier_1',
  status: 'rejected',
};

it('only keeps the supplier and merchant IDs and terminal status', () => {
  expect(
    petrockGiftCardCallbackSchema.parse({ ...feedback, replay: 'untrusted' })
  ).toEqual(feedback);
  expect(
    petrockGiftCardCallbackSchema.safeParse({ ...feedback, status: 'accepted' })
      .success
  ).toBe(false);
  expect(
    petrockGiftCardCallbackSchema.safeParse({
      ...feedback,
      reference_id: 'unbound',
    }).success
  ).toBe(false);
  expect(
    petrockGiftCardCallbackSchema.safeParse({
      ...feedback,
      order_id: 'a'.repeat(128),
    }).success
  ).toBe(true);
  expect(
    petrockGiftCardCallbackSchema.safeParse({
      ...feedback,
      order_id: 'a'.repeat(129),
    }).success
  ).toBe(false);
});

it('requires a 64-character lowercase hexadecimal callback token', () => {
  expect(
    petrockGiftCardCallbackTokenSchema.safeParse('a'.repeat(64)).success
  ).toBe(true);
  expect(
    petrockGiftCardCallbackTokenSchema.safeParse('a'.repeat(63)).success
  ).toBe(false);
  expect(
    petrockGiftCardCallbackTokenSchema.safeParse('Z'.repeat(64)).success
  ).toBe(false);
});

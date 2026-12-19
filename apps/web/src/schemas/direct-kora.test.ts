import { expect, it } from 'vitest';
import {
  directKoraCharge,
  directKoraEnvelope,
  directKoraInitialization,
  directKoraTerminal,
} from './direct-kora';

it('requires boolean API success and the requested checkout reference', () => {
  expect(
    directKoraEnvelope.safeParse({ status: 'false', data: {} }).success
  ).toBe(false);
  expect(
    directKoraInitialization('one').safeParse({
      reference: 'two',
      checkout_url: 'https://checkout.korapay.com',
    }).success
  ).toBe(false);
});
it('keeps terminal outcomes separate from settlement evidence', () => {
  const data = {
    reference: 'one',
    currency: 'NGN',
    amount: 50,
    status: 'failed',
  };
  expect(directKoraTerminal.parse(data)).toEqual(data);
  expect(directKoraCharge.safeParse({ ...data, fee: 1 }).success).toBe(false);
});

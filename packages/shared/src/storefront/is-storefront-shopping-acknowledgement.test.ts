import { expect, it } from 'vitest';
import { isStorefrontShoppingAcknowledgement } from './is-storefront-shopping-acknowledgement';

it.each([
  'Thanks!',
  'Thank you so much.',
  'Okay',
  'Got it.',
])('recognizes the acknowledgement %s', (text) =>
  expect(isStorefrontShoppingAcknowledgement(text)).toBe(true));

it.each([
  'Thanks, show me a Samsung',
  'Okay, change to gold',
  'Yes',
  '',
])('does not assume the shopper stayed on the same subject for %s', (text) =>
  expect(isStorefrontShoppingAcknowledgement(text)).toBe(false));

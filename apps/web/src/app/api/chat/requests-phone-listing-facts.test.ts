import { expect, it } from 'vitest';
import { requestsPhoneListingFacts } from './requests-phone-listing-facts';

it.each([
  ['Abeg how much is the iPhone 15?', true],
  ['Is the iPhone 15 still in stock?', true],
  ['Does it support wireless charging?', false],
])('recognizes a request for listing facts in %s', (text, requested) => {
  expect(requestsPhoneListingFacts(text)).toBe(requested);
});

import { expect, it } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { isMatchingPhoneListing } from './is-matching-phone-listing';

const listing: ChatProductResult = {
  id: 'product-1',
  slug: 'iphone-15',
  name: 'iPhone 15 128GB',
  category: 'Phones',
  brand: 'Apple',
  description: null,
  image_url: null,
  price: 450000,
  stock: 1,
  status: 'active',
};
const phone = 'iphone 15';

it('matches an exact handset with a public product route', () => {
  expect(isMatchingPhoneListing(listing, phone)).toBe(true);
  expect(
    isMatchingPhoneListing(
      { ...listing, slug: null, id: '11111111-1111-4111-8111-111111111111' },
      phone
    )
  ).toBe(true);
});

it.each([
  { slug: null },
  { name: 'Apple smartphone' },
  { name: 'iPhone 15 Pro 128GB' },
  { name: 'iPhone 15 or iPhone 16' },
  { category: 'Repair parts' },
  { name: 'iPhone 15 case' },
  { name: 'iPhone 15 replacement screen' },
  { name: 'iPhone 15 Wi-Fi-only' },
])('excludes a non-matching listing %j', (override) => {
  expect(isMatchingPhoneListing({ ...listing, ...override }, phone)).toBe(
    false
  );
});

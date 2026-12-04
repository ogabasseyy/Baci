import { expect, it, vi } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { parsePhoneOptions } from './ogabassey-phone-options';
import { searchOgabasseyPhoneListings } from './search-ogabassey-phone-listings';

const phone: ChatProductResult = {
  id: 'phone',
  name: 'iPhone 16',
  brand: 'Apple',
  category: 'Phones',
  description: null,
  image_url: null,
  price: 1,
  stock: 1,
  status: 'active',
};

it('keeps a partial page without a second lookup', async () => {
  const search = vi.fn().mockResolvedValue([phone]);
  await expect(
    searchOgabasseyPhoneListings(
      'iphone se 3',
      parsePhoneOptions('256GB'),
      search
    )
  ).resolves.toEqual([phone]);
  expect(search.mock.calls).toEqual([['iphone se']]);
});

it('merges a qualified lookup into a full page without duplicate listings', async () => {
  const page = Array.from({ length: 10 }, (_, index) => ({
    ...phone,
    id: String(index),
  }));
  const search = vi
    .fn()
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce([page[0], phone]);
  await expect(
    searchOgabasseyPhoneListings(
      'iphone 16',
      parsePhoneOptions('1TB blue open box'),
      search
    )
  ).resolves.toEqual([...page, phone]);
  expect(search.mock.calls).toEqual([
    ['iphone 16'],
    ['iphone 16 1TB blue open box'],
  ]);
});

it('keeps the base page if the configured lookup fails', async () => {
  const page = Array.from({ length: 10 }, (_, index) => ({
    ...phone,
    id: String(index),
  }));
  const search = vi
    .fn()
    .mockResolvedValueOnce(page)
    .mockRejectedValueOnce(new Error('offline'));
  await expect(
    searchOgabasseyPhoneListings(
      'iphone 16',
      parsePhoneOptions('256GB'),
      search
    )
  ).resolves.toEqual(page);
  expect(search).toHaveBeenCalledTimes(2);
});

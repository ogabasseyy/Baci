import { expect, it, vi } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { parsePhoneOptions } from './ogabassey-phone-options';
import { searchOgabasseyPhoneListings } from './search-ogabassey-phone-listings';

const phone: ChatProductResult = {
  id: 'phone',
  name: 'iPhone 16',
  slug: 'iphone-16',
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
  ).resolves.toMatchObject({ listings: [phone], incomplete: false });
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
  ).resolves.toMatchObject({ listings: [...page, phone], incomplete: false });
  expect(search.mock.calls).toEqual([
    ['iphone 16'],
    ['iphone 16 1TB blue open box'],
  ]);
});

it('does not conclude an exact model is absent from a saturated family page', async () => {
  const page = Array.from({ length: 10 }, (_, index) => ({
    ...phone,
    id: String(index),
    name: 'iPhone 16 Pro',
    slug: 'iphone-16-pro',
  }));
  const search = vi.fn().mockResolvedValue(page);
  await expect(
    searchOgabasseyPhoneListings('iphone 16', parsePhoneOptions(''), search)
  ).resolves.toEqual({ listings: page, incomplete: true });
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
  ).resolves.toEqual({ listings: page, incomplete: true });
  expect(search).toHaveBeenCalledTimes(2);
});

it('looks for a budget match outside a full relevance page', async () => {
  const page = Array.from({ length: 10 }, (_, index) => ({
    ...phone,
    id: String(index),
  }));
  const search = vi
    .fn()
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce([phone]);
  await expect(
    searchOgabasseyPhoneListings('iphone 16', parsePhoneOptions(''), search, {
      amount: 400000,
      exclusive: false,
    })
  ).resolves.toMatchObject({ listings: [...page, phone], incomplete: false });
  expect(search.mock.calls).toEqual([['iphone 16'], ['iphone 16', 400000]]);
});

it('looks for the requested configuration within the same exclusive budget', async () => {
  const amount = 400_000;
  const ceiling = amount * (1 - Number.EPSILON);
  const page = Array.from({ length: 10 }, (_, index) => ({
    ...phone,
    id: String(index),
  }));
  const configured = { ...phone, name: 'iPhone 16 256GB Blue Used' };
  const search = vi.fn(async (query: string, maxPrice?: number) =>
    query === 'iphone 16 256GB blue used' && maxPrice === ceiling
      ? [configured]
      : page
  );
  const result = await searchOgabasseyPhoneListings(
    'iphone 16',
    parsePhoneOptions('256GB blue used'),
    search,
    { amount, exclusive: true }
  );
  expect(result.listings).toContainEqual(configured);
  expect(search).toHaveBeenCalledWith('iphone 16 256GB blue used', ceiling);
});

it('looks up each explicitly allowed capacity after a full first page', async () => {
  const page = Array.from({ length: 10 }, (_, index) => ({
    ...phone,
    id: String(index),
  }));
  const search = vi.fn(async (query: string) =>
    query === 'iphone 16' ? page : [{ ...phone, id: query }]
  );
  const result = await searchOgabasseyPhoneListings(
    'iphone 16',
    parsePhoneOptions('256GB or 512GB'),
    search
  );
  expect(result.listings.map(({ id }) => id)).toEqual([
    ...page.map(({ id }) => id),
    'iphone 16 256GB',
    'iphone 16 512GB',
  ]);
});

it.each([
  ['galaxy s24', 'samsung s24', 'Samsung S24 8GB 128GB'],
  ['galaxy a15 lte', 'samsung a15 lte', 'Samsung A15 LTE 4GB 128GB'],
  ['galaxy m35', 'samsung m35', 'Samsung M35 6GB 128GB'],
  ['galaxy f15', 'samsung f15', 'Samsung F15 6GB 128GB'],
])('finds %s listings named with the Samsung brand', async (model, alias, name) => {
  const samsung = { ...phone, brand: 'Samsung', name };
  const search = vi.fn(async (query: string) =>
    query === alias ? [samsung] : []
  );
  await expect(
    searchOgabasseyPhoneListings(model, parsePhoneOptions('128GB'), search)
  ).resolves.toMatchObject({ listings: [samsung], incomplete: false });
  expect(search.mock.calls).toEqual([[model], [alias]]);
});

it('looks up combinations of allowed storage and finish values when the first page is full', async () => {
  const page = Array.from({ length: 10 }, (_, index) => ({
    ...phone,
    id: String(index),
  }));
  const configured = { ...phone, name: 'iPhone 16 512GB Blue' };
  const search = vi.fn(async (query: string) =>
    query === 'iphone 16 512GB blue' ? [configured] : page
  );
  await expect(
    searchOgabasseyPhoneListings(
      'iphone 16',
      parsePhoneOptions('256GB or 512GB, black or blue'),
      search
    )
  ).resolves.toMatchObject({
    listings: [...page, configured],
    incomplete: false,
  });
  expect(search.mock.calls.map(([query]) => query)).toEqual([
    'iphone 16',
    'iphone 16 256GB black',
    'iphone 16 512GB black',
    'iphone 16 256GB blue',
    'iphone 16 512GB blue',
  ]);
});

it('caps supplemental searches on a model with many option combinations across aliases', async () => {
  const page = Array.from({ length: 10 }, (_, index) => ({
    ...phone,
    id: String(index),
  }));
  const search = vi.fn().mockResolvedValue(page);
  await searchOgabasseyPhoneListings(
    'galaxy s24',
    parsePhoneOptions(
      '128/256/512/1024GB, black, white, blue, green, open box or used'
    ),
    search,
    { amount: 400000, exclusive: false }
  );
  expect(search).toHaveBeenCalledTimes(10);
  expect(search).toHaveBeenCalledWith('galaxy s24', 400000);
  expect(search).toHaveBeenCalledWith('samsung s24', 400000);
});

it('marks a limited configuration search as incomplete even when every queried page succeeds', async () => {
  const page = Array.from({ length: 10 }, (_, index) => ({
    ...phone,
    id: String(index),
  }));
  const search = vi.fn(async (query: string) =>
    query === 'iphone 16' ? page : []
  );
  const result = await searchOgabasseyPhoneListings(
    'iphone 16',
    {
      storage: [256, 512],
      colors: ['black', 'blue'],
      conditions: ['new', 'used'],
    },
    search
  );
  expect(search).toHaveBeenCalledTimes(7);
  expect(result.incomplete).toBe(true);
});

it('keeps an unavailable result if an alias failed and the other returned nothing', async () => {
  const search = vi
    .fn()
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce(new Error('offline'));
  await expect(
    searchOgabasseyPhoneListings('galaxy s24', parsePhoneOptions(''), search)
  ).resolves.toEqual({ listings: [], incomplete: true });
});

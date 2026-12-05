import { expect, it } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { parsePhoneOptions } from './ogabassey-phone-options';
import { rankPhoneListings } from './rank-phone-listings';

function phone(id: string, name: string): ChatProductResult {
  return {
    brand: 'Apple',
    category: 'Phones',
    description: null,
    id,
    image_url: null,
    name,
    price: 450000,
    slug: id,
    status: 'active',
    stock: 1,
  };
}

it('distinguishes a missing model from an incompatible known listing', () => {
  const selection = parsePhoneOptions('256GB');
  expect(rankPhoneListings([], 'iphone 15', selection)).toEqual({
    modelFound: false,
    tied: [],
    alternatives: [],
  });
  expect(
    rankPhoneListings(
      [phone('128gb', 'iPhone 15 128GB')],
      'iphone 15',
      selection
    )
  ).toEqual({ modelFound: true, tied: [], alternatives: [] });
});

it('ranks matching configurations and keeps stable order within ties', () => {
  const generic = phone('generic', 'iPhone 15');
  const first = phone('first', 'iPhone 15 256GB Black');
  const second = phone('second', 'iPhone 15 256GB Blue');
  const capacityOnly = phone('capacity-only', 'iPhone 15 256GB');
  const result = rankPhoneListings(
    [
      generic,
      phone('pro', 'iPhone 15 Pro 256GB Black'),
      first,
      phone('case', 'iPhone 15 256GB Black case'),
      phone('wrong-color', 'iPhone 15 256GB Pink'),
      capacityOnly,
      second,
    ],
    'iphone 15',
    parsePhoneOptions('256GB black or blue')
  );
  expect(result).toEqual({
    modelFound: true,
    tied: [first, second],
    alternatives: [capacityOnly, generic],
  });
});

it('keeps an option-bearing parent eligible despite its default title option', () => {
  const parent = {
    ...phone('matrix', 'iPhone 15 128GB'),
    variant_model: 'sku_matrix' as const,
  };
  const result = rankPhoneListings(
    [phone('single', 'iPhone 15 128GB'), parent],
    'iphone 15',
    parsePhoneOptions('256GB')
  );
  expect(result.tied).toEqual([parent]);
});

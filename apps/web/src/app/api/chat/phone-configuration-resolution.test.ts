import { expect, it } from 'vitest';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { summarizePhoneFacts } from './ogabassey-phone-facts';
import { parsePhoneOptions } from './ogabassey-phone-options';
import { presentPhoneShoppingReply } from './present-phone-shopping-reply';

const matrix: ChatwootProductCard = {
  name: 'iPhone 11',
  slug: 'iphone-11',
  currency: 'NGN',
  price: 250000,
  availability: 'in_stock',
  variants: [
    {
      id: '1',
      price: 250000,
      attributes: { color: 'Purple', storage: '128GB' },
      availability: 'in_stock',
      condition: 'used',
    },
    {
      id: '2',
      price: 350000,
      attributes: { color: 'Purple', storage: '256GB' },
      availability: 'in_stock',
      condition: 'used',
    },
    {
      id: '3',
      price: 200000,
      attributes: { color: 'Purple', storage: '64GB' },
      availability: 'out_of_stock',
      condition: 'used',
    },
    {
      id: '4',
      price: 260000,
      attributes: { color: 'Yellow', storage: '128GB' },
      availability: 'in_stock',
      condition: 'used',
    },
  ],
};
function lookup(text: string) {
  const facts = summarizePhoneFacts(
    matrix,
    parsePhoneOptions(text),
    { amount: 300000, exclusive: false },
    new Intl.NumberFormat('en-NG')
  );
  return presentPhoneShoppingReply(
    [{ facts, line: facts.line, products: [] }],
    []
  );
}
it('offers only purchasable capacities for the requested finish, condition and budget without selecting a substitute', () => {
  const result = lookup('used purple 512GB');
  expect(result.text).toContain('isn’t listed');
  expect(result.text).toContain('128 GB');
  expect(result.text).not.toMatch(/64 GB|256 GB|Yellow|250,000/);
  expect(result.events).toEqual([]);
  expect(result).toMatchObject({ unavailableConfiguration: true });
});
it('keeps a capacity when only the requested colour is missing', () => {
  const result = lookup('used green 128GB');
  expect(result.text).toContain('Purple');
  expect(result.text).toContain('Yellow');
  expect(result.text).not.toContain('256 GB');
});
it('distinguishes sold out, missing and over budget', () => {
  expect(lookup('used purple 64GB').text).toContain('Out of stock');
  expect(lookup('used purple 256GB').text).toContain('budget');
  expect(lookup('used green 512GB').text).toContain('isn’t listed');
});

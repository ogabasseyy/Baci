import { expect, it } from 'vitest';
import type { ChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { summarizePhoneFacts } from './ogabassey-phone-facts';
import { parsePhoneOptions } from './ogabassey-phone-options';

const money = new Intl.NumberFormat('en-NG', {
  style: 'currency',
  currency: 'NGN',
  maximumFractionDigits: 0,
});
const phone: ChatwootProductCard = {
  slug: 'iphone-13',
  name: 'iPhone 13',
  currency: 'NGN',
  price: 350000,
  availability: 'in_stock',
  variants: [
    {
      id: '1',
      price: 350000,
      availability: 'in_stock',
      attributes: { color: 'Blue', storage: '128 GB' },
    },
    {
      id: '2',
      price: 250000,
      availability: 'out_of_stock',
      attributes: { color: 'Midnight', storage: '128 GB' },
    },
  ],
};

it('preserves the exact inspected variant on a configured in-stock result', () => {
  const id = 'af198260-f0d7-4f89-ae4b-f5a055759001';
  const configured = {
    ...phone,
    variants: [{ ...phone.variants[0], id }, phone.variants[1]],
  };
  expect(
    summarizePhoneFacts(
      configured,
      parsePhoneOptions('128GB blue'),
      undefined,
      money
    )
  ).toMatchObject({ min: 350000, selection: { variant_id: id } });
  expect(
    summarizePhoneFacts(configured, parsePhoneOptions(''), undefined, money)
      .selection
  ).toBeUndefined();
});

it('opens the offer quoted in the card when more than one grade matches', () => {
  const usedId = 'af198260-f0d7-4f89-ae4b-f5a055759001';
  const openBoxId = 'af198260-f0d7-4f89-ae4b-f5a055759002';
  const card: ChatwootProductCard = {
    ...phone,
    variants: [
      {
        ...phone.variants[0],
        id: openBoxId,
        condition: 'open_box',
        price: 400000,
      },
      { ...phone.variants[0], id: usedId, condition: 'used' },
    ],
  };
  expect(
    summarizePhoneFacts(card, parsePhoneOptions('128GB blue'), undefined, money)
  ).toMatchObject({ min: 350000, selection: { variant_id: usedId } });
});

it('does not substitute an in-stock color for a sold-out finish', () => {
  const facts = summarizePhoneFacts(
    phone,
    parsePhoneOptions('128GB Midnight'),
    undefined,
    money
  );
  expect(facts.min).toBeUndefined();
  expect(facts.line).toContain('Out of stock');
});

it('matches a base color to the variant finish while retaining the exact stock facts', () => {
  const card: ChatwootProductCard = {
    ...phone,
    variants: [
      { ...phone.variants[0], attributes: { color: 'Black Titanium' } },
    ],
  };
  const choice = summarizePhoneFacts(
    card,
    parsePhoneOptions('black'),
    undefined,
    money
  );
  expect(choice.min).toBe(350000);
  expect(choice.line).toContain('Black Titanium');
  expect(
    summarizePhoneFacts(
      card,
      parsePhoneOptions('Phantom Black'),
      undefined,
      money
    ).min
  ).toBeUndefined();
});

it('answers with the inspected variant when the parent title names a different default size', () => {
  const card: ChatwootProductCard = {
    ...phone,
    name: 'iPhone 13 128 GB',
    variants: [{ ...phone.variants[0], attributes: { storage: '256 GB' } }],
  };
  const choice = summarizePhoneFacts(
    card,
    parsePhoneOptions('256 GB'),
    undefined,
    money
  );
  expect(choice.line).toContain('iPhone 13 (256 GB)');
  expect(choice.line).not.toContain('128 GB');
});

it('does not quote the price of a Wi-Fi-only variant for a phone request', () => {
  const card = {
    ...phone,
    variants: [
      ...phone.variants,
      {
        ...phone.variants[0],
        id: 'wifi',
        price: 210000,
        attributes: { connectivity: 'Wi-Fi only' },
      },
    ],
  };
  expect(
    summarizePhoneFacts(card, parsePhoneOptions(''), undefined, money).min
  ).toBe(350000);
});

it('uses prices only from in-stock options within the requested budget', () => {
  const facts = summarizePhoneFacts(
    phone,
    parsePhoneOptions('128GB Blue'),
    { amount: 350000, exclusive: false },
    money
  );
  expect(facts.min).toBe(350000);
  expect(facts.storage).toEqual([128]);
  expect(
    summarizePhoneFacts(
      phone,
      parsePhoneOptions('128GB Blue'),
      { amount: 350000, exclusive: true },
      money
    ).min
  ).toBeUndefined();
});

it.each([
  ['128GB eMMC', '128GB', 128],
  ['1TB NVMe', '1TB', 1024],
  ['128GB ROM', '128GB', 128],
  ['8GB RAM / 256GB storage', '256GB', 256],
  ['1.5TB storage', '1.5TB', 1536],
])('verifies capacities with storage-medium suffixes: %s', (catalogStorage, requestedStorage, capacity) => {
  const card: ChatwootProductCard = {
    ...phone,
    variants: [
      { ...phone.variants[0], attributes: { storage: catalogStorage } },
    ],
  };
  const facts = summarizePhoneFacts(
    card,
    parsePhoneOptions(requestedStorage),
    undefined,
    money
  );
  expect(facts.min).toBe(350000);
  expect(facts.storage).toEqual([capacity]);
});

it.each([
  true,
  false,
])('keeps unknown conditions out of new-only results (with variants: %s)', (withVariants) => {
  const card = { ...phone, variants: withVariants ? phone.variants : [] };
  const facts = summarizePhoneFacts(
    card,
    parsePhoneOptions('brand new'),
    undefined,
    money
  );
  expect(facts.min).toBeUndefined();
  expect(facts.line).toContain('couldn’t verify that configuration');
  const unfiltered = summarizePhoneFacts(
    card,
    parsePhoneOptions(''),
    undefined,
    money
  );
  expect(unfiltered.min).toBe(350000);
  expect(unfiltered.line).not.toContain('Condition: new.');
});

it('confirms a new-only request when the catalog provides the condition', () => {
  const facts = summarizePhoneFacts(
    { ...phone, condition: 'new' },
    parsePhoneOptions('brand new'),
    undefined,
    money
  );
  expect(facts.min).toBe(350000);
  expect(facts.line).toContain('Condition: new.');
});

it('does not offer an explicitly used variant as new', () => {
  const facts = summarizePhoneFacts(
    { ...phone, variants: [{ ...phone.variants[0], condition: 'used' }] },
    parsePhoneOptions('new'),
    undefined,
    money
  );
  expect(facts.min).toBeUndefined();
});

it('reads capacity as a phone storage axis', () => {
  const facts = summarizePhoneFacts(
    {
      ...phone,
      variants: [{ ...phone.variants[0], attributes: { capacity: '128GB' } }],
    },
    parsePhoneOptions('128GB'),
    undefined,
    money
  );
  expect(facts.min).toBe(350000);
  expect(facts.storage).toEqual([128]);
});

it('uses a single listing storage size for color-only variants', () => {
  const facts = summarizePhoneFacts(
    {
      ...phone,
      name: 'iPhone 16 128GB',
      variants: [{ ...phone.variants[0], attributes: { color: 'Black' } }],
    },
    parsePhoneOptions('128GB in black'),
    undefined,
    money
  );
  expect(facts.min).toBe(350000);
  expect(facts.storage).toEqual([128]);
});

it('uses a single listing finish for storage-only variants', () => {
  const facts = summarizePhoneFacts(
    {
      ...phone,
      name: 'iPhone 16 Deep Purple',
      variants: [{ ...phone.variants[0], attributes: { storage: '128 GB' } }],
    },
    parsePhoneOptions('128GB in Deep Purple'),
    undefined,
    money
  );
  expect(facts.min).toBe(350000);
  expect(facts.line).toContain('Colors: deep purple.');
});

it('uses the catalog variant for a named Samsung finish', () => {
  const card = {
    ...phone,
    name: 'Samsung Galaxy S24',
    variants: [{ ...phone.variants[0], attributes: { color: 'Onyx Black' } }],
  };
  const facts = summarizePhoneFacts(
    card,
    parsePhoneOptions('Galaxy S24 in Onyx Black'),
    undefined,
    money
  );
  expect(facts.min).toBe(350000);
  expect(facts.line).toContain('(onyx black)');
});

it.each([
  ['128GB', { color: 'Red', storage: '128 GB' }],
  ['blue', { color: 'Blue', storage: '256 GB' }],
] as const)('does not choose an unrequested option for %s', (query, attributes) => {
  const blue = phone.variants[0];
  const variants = [blue, { ...blue, id: 'other', attributes }];
  const parsed = parsePhoneOptions(query);
  const card = { ...phone, variants };
  const facts = summarizePhoneFacts(card, parsed, undefined, money);
  expect(facts.min).toBe(350000);
  expect(facts.selection).toBeUndefined();
});

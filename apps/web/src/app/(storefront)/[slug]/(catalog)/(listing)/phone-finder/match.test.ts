import { expect, it } from 'vitest';
import { parseGB, resolvePair, shortlist } from './match';

const phone = {
  id: 'a',
  model: 'hot',
  name: 'HOT',
  price: 257500,
  storage: 128,
  ram: 4,
  condition: 'new',
  image: '',
  href: '',
  battery: 5000,
  refresh: 90,
  camera: 50,
  network: '4G',
  chip: '',
  screen: '',
  charging: 0,
};
const larger = { ...phone, id: 'b', price: 299900, storage: 256 };
const other = { ...phone, id: 'c', model: 'pro', price: 426250, battery: 6000 };
it('keeps the exact cheapest qualifying offer and never silently relaxes filters', () => {
  expect(shortlist([phone, larger, other], 300000, 256, 'new', [])).toEqual([
    larger,
  ]);
  expect(shortlist([phone], 250000, 0, 'new', [])).toEqual([]);
  expect(shortlist([phone], 450000, 0, 'used', [])).toEqual([]);
});
it('ranks preferences within budget and groups variants by model', () => {
  expect(
    shortlist([phone, larger, other], 450000, 128, 'any', ['Battery capacity'])
  ).toEqual([other, phone]);
  expect(shortlist([phone, larger], 450000, 128, 'any', ['Storage'])).toEqual([
    larger,
  ]);
});
it('handles units without mixing RAM with expansion', () => {
  expect(parseGB('1 TB')).toBe(1024);
  expect(parseGB('8GB + 8GB')).toBe(8);
  expect(parseGB(undefined)).toBe(0);
});

it('only opens a comparison for two distinct offers in the current catalogue', () => {
  const offers = [phone, larger];
  expect(resolvePair(offers, 'b,a')).toEqual([larger, phone]);
  for (const value of [
    undefined,
    'a',
    'a,a',
    'a,missing',
    'a,b,c',
    ['a', 'b'],
  ]) {
    expect(resolvePair(offers, value)).toEqual([]);
  }
});

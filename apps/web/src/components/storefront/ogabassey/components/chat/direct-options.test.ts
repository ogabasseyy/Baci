import { expect, it } from 'vitest';
import {
  selectVariant,
  toCartSelection,
  variantChoices,
} from './direct-options';

const make = (
  id: string,
  storage: string,
  color: string,
  condition: 'used' | 'open_box' = 'used',
  available = true
) => ({
  id,
  attributes: { Storage: storage, Color: color },
  price: id === 'yellow' ? 306818 : 240000,
  availability: available ? ('in_stock' as const) : ('out_of_stock' as const),
  condition,
  image: 'https://shop.example/' + color,
});
const variants = [
  make('red', '128GB', 'Red'),
  make('black', '256GB', 'Black'),
  make('yellow', '256GB', 'Yellow'),
  make('other', '256GB', 'Yellow', 'open_box'),
  make('out', '128GB', 'Yellow', 'used', false),
];
it('keeps storage and condition across a colour change and carries the exact variant to cart', () => {
  const selected = selectVariant(variants, variants[1], 'Color', 'Yellow');
  expect(selected?.id).toBe('yellow');
  expect(toCartSelection(variants[2])).toMatchObject({
    variantId: 'yellow',
    storage: '256GB',
    color: 'Yellow',
    condition: 'used',
    variantAttributes: variants[2].attributes,
  });
  expect(variantChoices(variants).map((x) => x.label)).toEqual([
    'Storage',
    'Color',
    'Condition',
  ]);
});
it('cannot select unavailable inventory or silently switch another attribute', () => {
  expect(
    selectVariant(variants, variants[0], 'Color', 'Yellow')
  ).toBeUndefined();
  expect(selectVariant(variants, variants[2], 'Condition', 'open_box')).toEqual(
    variants[3]
  );
});
it('groups differently capitalized merchant labels as one option', () => {
  const red = {
    ...variants[0],
    attributes: { color: 'red', storage: '128GB' },
  };
  expect(variantChoices([...variants, red]).map((x) => x.label)).toEqual([
    'Storage',
    'Color',
    'Condition',
  ]);
});

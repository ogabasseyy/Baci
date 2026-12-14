import { expect, it } from 'vitest';
import { variants } from './direct-option.test-support';
import { variantChoices } from './direct-variant-choices';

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
it('groups aliases under one visible label and keeps distinct values selectable', () => {
  const alias = {
    ...variants[0],
    attributes: { Colour: 'Blue', storage_capacity: '128GB' },
  };
  expect(
    variantChoices([variants[0], alias]).find((axis) => axis.label === 'Color')
      ?.values
  ).toEqual(['Red', 'Blue']);
  expect(variantChoices([variants[0], alias])).toHaveLength(3);
});

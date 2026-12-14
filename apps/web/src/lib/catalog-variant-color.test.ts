import { expect, it } from 'vitest';
import { catalogVariantColor } from './catalog-variant-color';

it('ignores blank values, normalizes equivalent aliases and rejects genuine conflicts', () => {
  expect(catalogVariantColor({ Color: '', colour: '  ' })).toBeUndefined();
  expect(catalogVariantColor({ Color: '', colour: 'Yellow' })).toBe('yellow');
  expect(catalogVariantColor({ color: 'yellow', Colour: ' "YELLOW" ' })).toBe(
    'yellow'
  );
  expect(catalogVariantColor({ color: 'yellow', Colour: 'red' })).toBeNull();
});

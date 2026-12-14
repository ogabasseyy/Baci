import { expect, it } from 'vitest';
import { variants } from './direct-option.test-support';
import { selectVariant } from './select-direct-variant';

it('cannot select unavailable inventory or silently switch another attribute', () => {
  expect(
    selectVariant(variants, variants[0], 'Color', 'Yellow')
  ).toBeUndefined();
  expect(selectVariant(variants, variants[2], 'Condition', 'open_box')).toEqual(
    variants[3]
  );
});

it('only recovers a missing configuration through an unambiguous choice', () => {
  expect(selectVariant(variants, undefined, 'Color', 'Red')).toEqual(
    variants[0]
  );
  expect(selectVariant(variants, undefined, 'Color', 'Yellow')).toBeUndefined();
});

import { expect, it } from 'vitest';
import { variants } from './direct-option.test-support';
import { attribute } from './direct-option-attribute';

it('reads merchant attributes case-insensitively and exposes condition', () => {
  expect(attribute(variants[0], 'COLOR')).toBe('Red');
  expect(attribute(variants[0], 'condition')).toBe('used');
});

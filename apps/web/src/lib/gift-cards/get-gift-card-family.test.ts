import { expect, it } from 'vitest';
import { getGiftCardFamily } from './get-gift-card-family';

it('rejects unknown brands', () =>
  expect(getGiftCardFamily('unknown')).toBeUndefined());

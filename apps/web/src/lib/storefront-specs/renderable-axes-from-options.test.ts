import { expect, it } from 'vitest';
import { getRenderableAxesFromOptions } from './renderable-axes-from-options';

it('applies priority and exclusions to already merged options', () => {
  const options = {
    color: ['black', 'red'],
    storage: ['64GB', '128GB'],
    condition: ['new', 'used'],
    ram: ['4GB'],
  };
  expect(getRenderableAxesFromOptions(options)).toEqual([
    'condition',
    'storage',
  ]);
});

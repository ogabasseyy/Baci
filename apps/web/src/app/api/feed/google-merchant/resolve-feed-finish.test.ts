import { expect, it } from 'vitest';
import { resolveFeedFinish } from './resolve-feed-finish';

it('recognizes only supported swatches and usable names across aliases', () => {
  const finish = (attributes: Record<string, unknown>) => {
    const { name, hex } = resolveFeedFinish({ id: 'sku', attributes });
    return Boolean(name || hex);
  };
  expect(finish({ 'Colour HEX': '#123456', color: 'Unknown' })).toBe(true);
  expect(finish({ ' Color-Hex ': '#12', colour: '<b>N/A</b>' })).toBe(false);
  expect(finish({ colour: 'Midnight', color: 'N/A' })).toBe(true);
  expect(finish({ color: 2, colorhex: 'not specified' })).toBe(false);
});

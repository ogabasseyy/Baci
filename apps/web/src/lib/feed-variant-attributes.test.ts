import { expect, it } from 'vitest';
import {
  canonicalFeedAttributes,
  resolveFeedFinish,
} from './feed-variant-attributes';

it('recognizes only supported swatches and usable names across aliases', () => {
  const finish = (attributes: Record<string, unknown>) => {
    const { name, hex } = resolveFeedFinish({ attributes });
    return Boolean(name || hex);
  };
  expect(finish({ 'Colour HEX': '#123456', color: 'Unknown' })).toBe(true);
  expect(finish({ ' Color-Hex ': '#12', colour: '<b>N/A</b>' })).toBe(false);
  expect(finish({ colour: 'Midnight', color: 'N/A' })).toBe(true);
  expect(finish({ color: 2, colorhex: 'not specified' })).toBe(false);
});

it('preserves numeric capacities and uses the feed finish for normalized aliases', () => {
  const sku = {
    attributes: {
      Colour: ' White ',
      Color: 'Unknown',
      ' Colour-Hex ': '#FFF',
      Storage: 512,
      'sim type': ' Dual ',
      variant_id: 'other',
      Condition: 'new',
    },
  };
  expect(canonicalFeedAttributes(sku, resolveFeedFinish(sku))).toEqual({
    storage: 512,
    color: 'White',
    color_hex: '#FFF',
    sim_type: 'Dual',
  });
  expect(canonicalFeedAttributes(sku).color).toBe('Unknown');
});

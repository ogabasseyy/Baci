import { expect, it } from 'vitest';
import { canonicalFeedAttributes } from './feed-variant-attributes';
import { resolveFeedFinish } from './resolve-feed-finish';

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

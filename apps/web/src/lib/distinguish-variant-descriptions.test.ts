import { describe, expect, it } from 'vitest';
import { distinguishVariantDescriptions } from './distinguish-variant-descriptions';

function pair(first: Record<string, string>, second: Record<string, string>) {
  return distinguishVariantDescriptions(
    [{ attributes: first }, { attributes: second }],
    ['New.', 'New.']
  );
}

describe('distinguishVariantDescriptions', () => {
  it('preserves the public display details and graphics of the two laptop options', () => {
    expect(
      pair(
        { display: '15.6" FHD (1920×1080) IPS-LEVEL Display' },
        { display: '15.6-inch FHD 144Hz IPS-level' }
      )
    ).toEqual([
      'New, 15.6" FHD (1920×1080) IPS-LEVEL Display.',
      'New, 15.6-inch FHD 144Hz IPS-level.',
    ]);
    expect(
      pair(
        { display_type: 'FHD Laptop', graphics: 'Integrated Graphics' },
        {
          display_type: '14-inch FHD Touchscreen 2-in-1',
          graphics: 'Intel Iris Xe Graphics',
        }
      )
    ).toEqual([
      'New, FHD Laptop, Integrated Graphics.',
      'New, 14-inch FHD Touchscreen 2-in-1, Intel Iris Xe Graphics.',
    ]);
  });

  it('uses verified model and processor formats without copying supplier prose', () => {
    expect(
      pair(
        { model: 'HP OmniBook Ultra Flip 14-fh0013dx' },
        { model: 'HP OmniBook Ultra Flip 14-fh0016nia' }
      )
    ).toEqual([
      'New, HP OmniBook Ultra Flip 14-fh0013dx.',
      'New, HP OmniBook Ultra Flip 14-fh0016nia.',
    ]);
    expect(
      pair(
        {
          processor:
            'Intel Core Ultra 7 155U Processor (Series 1, up to 4.80GHz)',
        },
        { processor: 'Intel Core Ultra 5 125U Processor (up to 4.30GHz)' }
      )
    ).toEqual([
      'New, Intel Core Ultra 7 155U.',
      'New, Intel Core Ultra 5 125U.',
    ]);
  });

  it('distinguishes the listed configuration and warranty options', () => {
    expect(
      pair({ configuration: 'Standard' }, { Configuration: 'Premium' })
    ).toEqual(['New, Standard configuration.', 'New, Premium configuration.']);
    expect(pair({ warranty: '1-Year' }, { warranty: '3-Year' })).toEqual([
      'New, 1-year warranty option.',
      'New, 3-year warranty option.',
    ]);
  });

  it('does not infer graphics for a MacBook or a series for a TV lacking that value', () => {
    expect(pair({}, { gpu: '4GB vRAM' })).toEqual(['New.', 'New, 4GB VRAM.']);
    expect(pair({ gpu: '4GB Radeon' }, { gpu: '4GB vRAM' })).toEqual([
      'New, 4GB Radeon.',
      'New, 4GB VRAM.',
    ]);
    expect(
      pair({ resolution: '4K' }, { resolution: '4K', series: 'Premium' })
    ).toEqual(['New, 4K.', 'New, 4K, Premium series.']);
    expect(
      pair({ resolution: 'HD', features: 'HDR, AirPlay' }, { resolution: 'HD' })
    ).toEqual(['New, HD, HDR, AirPlay.', 'New, HD.']);
  });

  it('rejects arbitrary values and avoids manufacturing differences for identical options', () => {
    expect(
      pair(
        {
          model: 'Private serial 123',
          features: 'HDR, AirPlay on sale',
          display: 'without 144Hz',
          warranty: '3-Year Warranty guaranteed',
          configuration: '<b>Premium</b>',
          graphics: 'Integrated Graphics ₦999',
          processor: 'Intel Core Ultra 5 125U Processor (not included)',
          gpu: '4GB VRAM for sale',
          series: 'Premium edition',
          pn: 'internal',
          resolution: '4K at $500',
        },
        {}
      )
    ).toEqual(['New.', 'New.']);
    expect(pair({ sku: 'a' }, { sku: 'b' })).toEqual(['New.', 'New.']);
  });

  it('keeps the original text when more detail would exceed the limit or duplicate an existing description', () => {
    const long = `${'A'.repeat(149)}.`;
    const item = { attributes: { gpu: '4GB vRAM' } };
    expect(distinguishVariantDescriptions([item, item], [long, long])).toEqual([
      long,
      long,
    ]);
    expect(
      distinguishVariantDescriptions(
        [item, item, item],
        ['Used.', 'Used.', 'Used, 4GB VRAM.']
      )
    ).toEqual(['Used.', 'Used.', 'Used, 4GB VRAM.']);
    expect(
      distinguishVariantDescriptions([item, item], [undefined, undefined])
    ).toEqual([undefined, undefined]);
  });
});

it('accepts complete public configuration labels but excludes longer notes', () => {
  expect(
    pair({ configuration: 'Option A' }, { configuration: 'Option B' })
  ).toEqual(['New, Option A.', 'New, Option B.']);
  expect(
    pair(
      { configuration: 'Option A - internal' },
      { configuration: 'Option 89' }
    )
  ).toEqual(['New.', 'New.']);
});

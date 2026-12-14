import { describe, expect, it } from 'vitest';
import { catalogSelectionImage } from './catalog-selection-image';

const primary = 'https://cdn.example.test/primary.jpg';
const other = 'https://cdn.example.test/other.jpg';
const yellow = 'https://cdn.example.test/yellow.jpg';

describe('catalogSelectionImage', () => {
  it('uses a safe primary before the variant gallery and colour gallery', () => {
    expect(
      catalogSelectionImage(
        { primary_image: primary, images: [other] },
        { Yellow: [yellow] },
        'yellow'
      )
    ).toBe(primary);
  });
  it('skips unsafe sources and malformed entries in the variant gallery', () => {
    expect(
      catalogSelectionImage(
        {
          primary_image: 'javascript:bad',
          images: [
            false,
            null,
            {},
            'https://user:pass@example.test/x',
            { url: other },
          ],
        },
        { Yellow: [yellow] },
        'Yellow'
      )
    ).toBe(other);
  });
  it('normalizes serialized colour names on both sides and skips empty matching galleries', () => {
    expect(
      catalogSelectionImage(
        undefined,
        { yellow: null, '"Yellow"': ['http://unsafe.test/foo', yellow] },
        ` ''YELLOW'' `
      )
    ).toBe(yellow);
  });
  it('does not use a photo that contradicts the chosen colour', () => {
    expect(
      catalogSelectionImage(
        {
          attributes: { Colour: 'Red' },
          primary_image: other,
          images: [primary],
        },
        { yellow: [yellow] },
        'Yellow'
      )
    ).toBe(yellow);
  });
  it('ignores unrelated galleries, untrusted image objects and near matches', () => {
    expect(
      catalogSelectionImage(
        undefined,
        {
          'Light Yellow': [other],
          Yellow: [{ url: 1 }, 'data:text/html,test'],
        },
        'Yellow'
      )
    ).toBeUndefined();
    expect(catalogSelectionImage(undefined, null, undefined)).toBeUndefined();
  });
});

it('unwraps stored URLs before validating the scheme, credentials and gallery entries', () => {
  const wrapped = `  "${yellow}"  `;
  expect(
    catalogSelectionImage({ primary_image: wrapped }, null, 'Yellow')
  ).toBe(yellow);
  expect(
    catalogSelectionImage({ images: [{ url: wrapped }] }, null, 'Yellow')
  ).toBe(yellow);
  expect(
    catalogSelectionImage(
      undefined,
      {
        Yellow: [
          '"javascript:bad"',
          '"https://user:pass@example.test/"',
          wrapped,
        ],
      },
      'Yellow'
    )
  ).toBe(yellow);
  expect(
    catalogSelectionImage({ primary_image: '"javascript:alert(1)"' }, null)
  ).toBeUndefined();
});

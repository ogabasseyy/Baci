import { expect, it } from 'vitest';
import { collectProductSchemaSpecProperties } from './collect-product-schema-spec-properties';
import { makeSeoProduct } from './seo-utils-product-schema-test-helper';

it('keeps distinct properties that share long values and extra connectivity features', () => {
  const product = makeSeoProduct({
    product_key_specs: { wifi_bands: 'Wi-Fi 6', bluetooth_version: '5.0' },
  });
  const properties = collectProductSchemaSpecProperties({
    ...product,
    specifications: [
      {
        category: 'Features',
        items: [
          {
            label: 'Front camera features',
            value: 'HDR, panorama, night mode',
          },
          { label: 'Rear camera features', value: 'HDR, panorama, night mode' },

          { label: 'Connectivity', value: 'Wi-Fi 6, Bluetooth 5.0, NFC, GPS' },
        ],
      },
    ],
  }).getProperties();
  expect(properties.map((property) => property.name)).toEqual(
    expect.arrayContaining([
      'Front camera features',
      'Rear camera features',
      'Connectivity',
    ])
  );
});

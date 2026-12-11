import { describe, expect, it } from 'vitest';
import { collectProductSchemaSpecProperties } from './collect-product-schema-spec-properties';
import type { ProductKeySpecs } from './products';
import { makeSeoProduct } from './seo-utils-product-schema-test-helper';

describe('collectProductSchemaSpecProperties', () => {
  it('collects supported structured and legacy properties', () => {
    const collector = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Cameras',
        product_key_specs: { main_camera_mp: 24, has_nfc: true },
        specifications: [
          {
            category: 'Features',
            items: [{ label: 'Weather Sealing', value: 'No' }],
          },
        ],
      })
    );

    expect(collector.getProperties()).toEqual(
      expect.arrayContaining([
        {
          '@type': 'PropertyValue',
          name: 'Main Camera',
          value: 'Single 24MP',
        },
        { '@type': 'PropertyValue', name: 'NFC', value: 'Yes' },
        { '@type': 'PropertyValue', name: 'Weather Sealing', value: 'No' },
      ])
    );
  });

  it('checks value presence before card-slot and wireless custom checks', () => {
    const collector = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Smartphones',
        product_key_specs: {
          has_card_slot: true,
          has_wireless_charging: true,
          card_slot_type: null,
          wireless_charging_watt: undefined,
        } as unknown as ProductKeySpecs,
      })
    );

    const properties = collector.getProperties();
    expect(properties).not.toContainEqual(
      expect.objectContaining({ name: 'Card Slot' })
    );
    expect(properties).not.toContainEqual(
      expect.objectContaining({ name: 'Wireless Charging' })
    );
  });

  it('omits unknown measurements and unverified capability strings from JSON-LD', () => {
    for (const category of ['Action Cameras', 'Smartphones', 'Laptops']) {
      const collector = collectProductSchemaSpecProperties(
        makeSeoProduct({
          category,
          product_key_specs: {
            display_resolution: 'Unknown',
            has_nfc: 'Unknown',
            has_ois: 'Not specified',
          } as unknown as ProductKeySpecs,
        })
      );

      expect(collector.getProperties()).toEqual([]);
    }
  });

  it('drops stale mobile-only camera sections from JSON-LD', () => {
    const collector = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Cameras',
        specifications: [
          {
            category: 'Selfie Camera',
            items: [{ label: 'Resolution', value: '12MP' }],
          },
        ],
      })
    );

    expect(collector.getProperties()).toEqual([]);
  });

  it('drops taxonomy Radio legacy rows from camera JSON-LD', () => {
    const collector = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Action Cameras',
        specifications: [
          {
            category: 'Connectivity',
            items: [{ label: 'Radio', value: 'FM Radio' }],
          },
        ],
      })
    );

    expect(collector.getProperties()).toEqual([]);
  });

  it('preserves imaging resolution when display resolution is already keyed', () => {
    const collector = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Cameras',
        product_key_specs: {
          display_resolution: '3 inches',
        },
        specifications: [
          {
            category: 'Imaging',
            items: [{ label: 'Resolution', value: '24.2 MP' }],
          },
        ],
      })
    );

    expect(collector.getProperties()).toEqual(
      expect.arrayContaining([
        {
          '@type': 'PropertyValue',
          name: 'Display Resolution',
          value: '3 inches',
        },
        {
          '@type': 'PropertyValue',
          name: 'Resolution',
          value: '24.2 MP',
        },
      ])
    );
  });

  it('suppresses legacy specification rows when keyed specs already populated the canonical field', () => {
    const collector = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Smartphones',
        product_key_specs: { ram_gb: 8 },
        specifications: [
          {
            category: 'Memory',
            items: [{ label: 'RAM', value: '16GB' }],
          },
        ],
      })
    );

    expect(collector.getProperties()).toEqual([
      { '@type': 'PropertyValue', name: 'RAM', value: '8GB' },
    ]);
  });

  it('ignores legacy specification rows with non-string labels', () => {
    const collector = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Cameras',
        specifications: [
          {
            category: 'Imaging',
            items: [{ label: 123 as unknown as string, value: '48MP' }],
          },
        ],
      })
    );

    expect(collector.getProperties()).toEqual([]);
  });

  it('ignores legacy specification rows with non-string section names', () => {
    const collector = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Cameras',
        specifications: [
          {
            category: 123 as unknown as string,
            items: [{ label: 'Resolution', value: '48MP' }],
          },
        ],
      })
    );

    expect(collector.getProperties()).toEqual([]);
  });

  it('deduplicates overlapping display, protection/durability, and battery concepts across keyed and legacy specs', () => {
    const collector = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Smartphones',
        product_key_specs: {
          display_type: 'LTPO AMOLED',
          ip_rating: 'IP68',
          battery_mah: 5000,
        },
        specifications: [
          {
            category: 'Display',
            items: [
              { label: 'Display', value: '6.8-inch AMOLED' },
              { label: 'Display Type', value: 'Dynamic AMOLED 2X' },
            ],
          },
          {
            category: 'Body',
            items: [
              { label: 'Protection', value: 'IP68 dust and water resistant' },
              { label: 'Durability', value: 'IP68 rated' },
            ],
          },
          {
            category: 'Battery',
            items: [
              { label: 'Battery', value: '5000mAh Li-Ion' },
              { label: 'Battery Capacity', value: '5000mAh' },
            ],
          },
        ],
      })
    );

    expect(collector.getProperties()).toEqual([
      { '@type': 'PropertyValue', name: 'IP Rating', value: 'IP68' },
      { '@type': 'PropertyValue', name: 'Display Type', value: 'LTPO AMOLED' },
      { '@type': 'PropertyValue', name: 'Battery Capacity', value: '5000mAh' },
    ]);
  });

  it('deduplicates overlapping concepts within legacy specifications when keyed specs are absent', () => {
    const collector = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Smartphones',
        specifications: [
          {
            category: 'General',
            items: [
              { label: 'Display', value: 'AMOLED' },
              { label: 'Display Type', value: 'AMOLED 120Hz' },
              { label: 'Protection', value: 'IP68' },
              { label: 'Durability', value: 'IP68 water resistant' },
              { label: 'Battery Capacity', value: '5500mAh' },
              { label: 'Battery', value: '5500mAh non-removable' },
            ],
          },
        ],
      })
    );

    expect(collector.getProperties()).toEqual([
      { '@type': 'PropertyValue', name: 'Display', value: 'AMOLED' },
      { '@type': 'PropertyValue', name: 'Protection', value: 'IP68' },
      { '@type': 'PropertyValue', name: 'Battery Capacity', value: '5500mAh' },
    ]);
  });

  it('preserves Battery life runtime separately from Battery Capacity across keyed and legacy specs', () => {
    const keyedCollector = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Smartphones',
        product_key_specs: {
          battery_mah: 5000,
        },
        specifications: [
          {
            category: 'Battery',
            items: [
              { label: 'Battery Capacity', value: '5000mAh' },
              { label: 'Battery life', value: 'Up to 2 days' },
            ],
          },
        ],
      })
    );

    expect(keyedCollector.getProperties()).toEqual([
      { '@type': 'PropertyValue', name: 'Battery Capacity', value: '5000mAh' },
      { '@type': 'PropertyValue', name: 'Battery life', value: 'Up to 2 days' },
    ]);

    const legacyCollector = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Smartphones',
        specifications: [
          {
            category: 'Battery',
            items: [
              { label: 'Battery Capacity', value: '5500mAh' },
              { label: 'Battery life', value: '24 hours video playback' },
            ],
          },
        ],
      })
    );

    expect(legacyCollector.getProperties()).toEqual([
      { '@type': 'PropertyValue', name: 'Battery Capacity', value: '5500mAh' },
      {
        '@type': 'PropertyValue',
        name: 'Battery life',
        value: '24 hours video playback',
      },
    ]);
  });

  it('preserves Display Protection glass when product_key_specs.ip_rating is populated while deduplicating Body Protection', () => {
    const collector = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Smartphones',
        product_key_specs: {
          ip_rating: 'IP68',
        },
        specifications: [
          {
            category: 'Display',
            items: [
              { label: 'Protection', value: 'Corning Gorilla Glass Victus 2' },
              {
                label: 'Display Protection',
                value: 'Corning Gorilla Glass Victus 2',
              },
            ],
          },
          {
            category: 'Body',
            items: [
              { label: 'Protection', value: 'IP68 dust and water resistant' },
            ],
          },
        ],
      })
    );

    expect(collector.getProperties()).toEqual([
      { '@type': 'PropertyValue', name: 'IP Rating', value: 'IP68' },
      {
        '@type': 'PropertyValue',
        name: 'Protection',
        value: 'Corning Gorilla Glass Victus 2',
      },
    ]);
  });

  it('preserves Selfie Camera Video when product_key_specs.rear_camera_video is populated while deduplicating Main Camera Video', () => {
    const collector = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Smartphones',
        product_key_specs: {
          rear_camera_video: '4K@60fps',
        },
        specifications: [
          {
            category: 'Main Camera',
            items: [{ label: 'Video', value: '4K@60fps HDR10+' }],
          },
          {
            category: 'Selfie Camera',
            items: [{ label: 'Video', value: '4K@30fps' }],
          },
        ],
      })
    );

    expect(collector.getProperties()).toEqual([
      {
        '@type': 'PropertyValue',
        name: 'Video Recording',
        value: '4K@60fps',
      },
      {
        '@type': 'PropertyValue',
        name: 'Video',
        value: '4K@30fps',
      },
    ]);
  });

  it('preserves Main Camera and Selfie Camera Features separately and scopes unknown fallback concepts by section', () => {
    const collector = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Smartphones',
        specifications: [
          {
            category: 'Main Camera',
            items: [{ label: 'Features', value: 'LED flash, HDR, panorama' }],
          },
          {
            category: 'Selfie Camera',
            items: [{ label: 'Features', value: 'HDR, autofocus' }],
          },
          {
            category: 'Display',
            items: [
              { label: 'Notes', value: 'Anti-reflective coating' },
              { label: 'Notes', value: 'Duplicate display note' },
            ],
          },
          {
            category: 'Sound',
            items: [{ label: 'Notes', value: 'Dolby Atmos tuned' }],
          },
        ],
      })
    );

    expect(collector.getProperties()).toEqual([
      {
        '@type': 'PropertyValue',
        name: 'Features',
        value: 'LED flash, HDR, panorama',
      },
      {
        '@type': 'PropertyValue',
        name: 'Features',
        value: 'HDR, autofocus',
      },
      {
        '@type': 'PropertyValue',
        name: 'Notes',
        value: 'Anti-reflective coating',
      },
      {
        '@type': 'PropertyValue',
        name: 'Notes',
        value: 'Dolby Atmos tuned',
      },
    ]);
  });

  it('retains Display screen-size specs alongside keyed display_type while deduplicating keyed screen_size_inches', () => {
    const withDisplayTypeOnly = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Smartphones',
        product_key_specs: {
          display_type: 'AMOLED',
        },
        specifications: [
          {
            category: 'Key Specs',
            items: [{ label: 'Display', value: '6.8 inches' }],
          },
        ],
      })
    );

    expect(withDisplayTypeOnly.getProperties()).toEqual([
      { '@type': 'PropertyValue', name: 'Display Type', value: 'AMOLED' },
      { '@type': 'PropertyValue', name: 'Display', value: '6.8 inches' },
    ]);

    const withScreenSize = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Smartphones',
        product_key_specs: {
          display_type: 'AMOLED',
          screen_size_inches: 6.8,
        },
        specifications: [
          {
            category: 'Key Specs',
            items: [{ label: 'Display', value: '6.8 inches' }],
          },
        ],
      })
    );

    expect(withScreenSize.getProperties()).toEqual([
      { '@type': 'PropertyValue', name: 'Display Type', value: 'AMOLED' },
      { '@type': 'PropertyValue', name: 'Screen Size', value: '6.8 inches' },
    ]);
  });

  it('preserves Selfie Camera and Main Camera Resolution separately from Display Resolution in legacy specs', () => {
    const collector = collectProductSchemaSpecProperties(
      makeSeoProduct({
        category: 'Smartphones',
        specifications: [
          {
            category: 'Display',
            items: [{ label: 'Resolution', value: '1080 x 2400 pixels' }],
          },
          {
            category: 'Main Camera',
            items: [{ label: 'Resolution', value: '50MP' }],
          },
          {
            category: 'Selfie Camera',
            items: [{ label: 'Resolution', value: '12MP' }],
          },
        ],
      })
    );

    expect(collector.getProperties()).toEqual([
      {
        '@type': 'PropertyValue',
        name: 'Resolution',
        value: '1080 x 2400 pixels',
      },
      {
        '@type': 'PropertyValue',
        name: 'Resolution',
        value: '50MP',
      },
      {
        '@type': 'PropertyValue',
        name: 'Resolution',
        value: '12MP',
      },
    ]);
  });
});

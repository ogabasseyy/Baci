import { createProductSchemaAdditionalPropertyCollector } from './product-schema-additional-properties';
import { resolveProductSchemaSpecConcept } from './product-schema-spec-vocabulary';
import { shouldIncludeProductSchemaSpec } from './product-schema-specs';
import type { Product } from './products';
import { hasSupportedCardSlotType } from './storefront-specs/has-supported-card-slot-type';

interface SpecMapping {
  key: string;
  name: string;
  format?: (value: string | number | boolean) => string;
  check?: (value: string | number | boolean) => boolean;
}

function hasPresentSpecValue(
  value: unknown
): value is string | number | boolean {
  if (typeof value === 'string') {
    return value.trim().length > 0;
  }

  return typeof value === 'number' || typeof value === 'boolean';
}

function normalizeLegacySpecSectionName(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined;
}

function seedVariantVaryingSpecKeys(product: Product, keys: Set<string>) {
  if (!Array.isArray(product.variants) || product.variants.length <= 1) return;
  const storages = new Set<string>();
  const rams = new Set<string>();
  const colors = new Set<string>();
  for (const { attributes } of product.variants) {
    const s = (attributes?.storage ?? attributes?.Storage)
      ?.trim()
      .toLowerCase();
    const r = (attributes?.ram ?? attributes?.RAM)?.trim().toLowerCase();
    const c = (attributes?.color ?? attributes?.Color ?? attributes?.colour)
      ?.trim()
      .toLowerCase();
    if (s) storages.add(s);
    if (r) rams.add(r);
    if (c) colors.add(c);
  }
  if (storages.size > 1) keys.add('storage_gb');
  if (rams.size > 1) keys.add('ram_gb');
  if (colors.size > 1) keys.add('available_colors');
}

export function collectProductSchemaSpecProperties(product: Product) {
  const collector = createProductSchemaAdditionalPropertyCollector();
  const keySpecs = product.product_key_specs;
  const populatedSpecKeys = new Set<string>();
  seedVariantVaryingSpecKeys(product, populatedSpecKeys);
  const emittedLongValues = new Set<string>();
  const recordEmittedValue = (rawValue: unknown) => {
    if (typeof rawValue !== 'string') return;
    const normalized = rawValue.trim().toLowerCase().replace(/\s+/g, ' ');
    if (normalized.length >= 12) {
      emittedLongValues.add(normalized);
    }
  };

  if (keySpecs && !Array.isArray(keySpecs)) {
    const mappings: SpecMapping[] = [
      { key: 'network_technology', name: 'Network Technology' },
      {
        key: 'has_5g',
        name: '5G Support',
        format: (value) => (value === true ? 'Yes' : 'No'),
      },
      {
        key: 'has_nfc',
        name: 'NFC',
        format: (value) => (value === true ? 'Yes' : 'No'),
      },
      {
        key: 'has_ois',
        name: 'OIS',
        format: (value) => (value === true ? 'Yes' : 'No'),
      },
      { key: 'dimensions_mm', name: 'Dimensions' },
      { key: 'weight_g', name: 'Weight', format: (value) => `${value}g` },
      { key: 'build_materials', name: 'Build' },
      { key: 'ip_rating', name: 'IP Rating' },
      { key: 'sim_type', name: 'SIM Type' },
      { key: 'display_type', name: 'Display Type' },
      {
        key: 'screen_size_inches',
        name: 'Screen Size',
        format: (value) => `${value} inches`,
      },
      { key: 'display_resolution', name: 'Display Resolution' },
      {
        key: 'refresh_rate_hz',
        name: 'Refresh Rate',
        format: (value) => `${value}Hz`,
      },
      {
        key: 'display_ppi',
        name: 'Pixel Density',
        format: (value) => `${value} ppi`,
      },
      {
        key: 'display_peak_brightness',
        name: 'Peak Brightness',
        format: (value) => `${value} nits`,
      },
      {
        key: 'android_version',
        name: 'Operating System',
        format: (value) => `Android ${value}`,
      },
      { key: 'chipset', name: 'Chipset' },
      { key: 'cpu_cores', name: 'CPU' },
      { key: 'gpu', name: 'GPU' },
      { key: 'ram_gb', name: 'RAM', format: (value) => `${value}GB` },
      {
        key: 'storage_gb',
        name: 'Internal Storage',
        format: (value) => `${value}GB`,
      },
      {
        key: 'card_slot_type',
        name: 'Card Slot',
        check: () => hasSupportedCardSlotType(keySpecs),
      },
      {
        key: 'front_camera_mp',
        name: 'Selfie Camera',
        format: (value) => `${value}MP`,
      },
      { key: 'rear_camera_video', name: 'Video Recording' },
      {
        key: 'has_stereo_speakers',
        name: 'Speakers',
        format: (value) => (value === true ? 'Stereo' : 'Mono'),
      },
      {
        key: 'has_headphone_jack',
        name: '3.5mm Headphone Jack',
        format: (value) => (value === true ? 'Yes' : 'No'),
      },
      { key: 'wifi_bands', name: 'WiFi' },
      { key: 'bluetooth_version', name: 'Bluetooth' },
      {
        key: 'usb_type',
        name: 'USB',
        format: (value) =>
          `${value}${keySpecs.has_usb_otg === true ? ' (OTG)' : ''}`,
      },
      {
        key: 'has_fm_radio',
        name: 'FM Radio',
        format: () => 'Yes',
        check: (value) => value === true,
      },
      { key: 'fingerprint_type', name: 'Fingerprint Sensor' },
      {
        key: 'battery_mah',
        name: 'Battery Capacity',
        format: (value) => `${value}mAh`,
      },
      {
        key: 'charging_watt',
        name: 'Fast Charging',
        format: (value) => `${value}W`,
      },
      {
        key: 'wireless_charging_watt',
        name: 'Wireless Charging',
        format: (value) => `${value}W`,
        check: () => keySpecs.has_wireless_charging === true,
      },
    ];

    if (
      hasPresentSpecValue(keySpecs.main_camera_mp) &&
      shouldIncludeProductSchemaSpec(product, {
        key: 'main_camera_mp',
        value: keySpecs.main_camera_mp,
      })
    ) {
      const cameraType =
        keySpecs.has_quad_camera === true
          ? 'Quad'
          : keySpecs.has_triple_camera === true
            ? 'Triple'
            : keySpecs.has_dual_camera === true
              ? 'Dual'
              : 'Single';
      const formattedCamera = `${cameraType} ${keySpecs.main_camera_mp}MP`;
      collector.add('Main Camera', formattedCamera);
      recordEmittedValue(formattedCamera);
      populatedSpecKeys.add('main_camera_mp');
    }

    for (const mapping of mappings) {
      if (populatedSpecKeys.has(mapping.key)) {
        continue;
      }
      const value = keySpecs[mapping.key] as unknown;
      if (!hasPresentSpecValue(value)) {
        continue;
      }
      if (mapping.check && !mapping.check(value)) {
        continue;
      }
      if (
        !shouldIncludeProductSchemaSpec(product, {
          key: mapping.key,
          value,
        })
      ) {
        continue;
      }

      const formattedValue = mapping.format
        ? mapping.format(value)
        : String(value);
      collector.add(mapping.name, formattedValue);
      recordEmittedValue(formattedValue);
      populatedSpecKeys.add(mapping.key);
    }
  }

  if (Array.isArray(product.specifications)) {
    for (const category of product.specifications) {
      if (!Array.isArray(category.items)) {
        continue;
      }

      const sectionName = normalizeLegacySpecSectionName(category.category);
      if (category.category != null && sectionName === undefined) {
        continue;
      }

      for (const item of category.items) {
        const label =
          typeof item.label === 'string' ? item.label.trim() : undefined;
        if (!label) {
          continue;
        }

        const normalizedLabelLower = label.toLowerCase().replace(/\s+/g, ' ');
        if (
          normalizedLabelLower === 'connectivity' &&
          populatedSpecKeys.has('wifi_bands') &&
          populatedSpecKeys.has('bluetooth_version')
        ) {
          continue;
        }

        const specConcept = resolveProductSchemaSpecConcept(
          label,
          sectionName,
          item.value
        );
        if (specConcept && populatedSpecKeys.has(specConcept)) {
          continue;
        }
        const normalizedItemValue =
          typeof item.value === 'string'
            ? item.value.trim().toLowerCase().replace(/\s+/g, ' ')
            : '';
        if (
          normalizedItemValue.length >= 12 &&
          emittedLongValues.has(normalizedItemValue)
        ) {
          continue;
        }

        if (
          shouldIncludeProductSchemaSpec(product, {
            label,
            section: sectionName,
            value: item.value,
          })
        ) {
          const previousCount = collector.getProperties().length;
          collector.add(label, item.value);
          if (collector.getProperties().length > previousCount) {
            recordEmittedValue(item.value);
            if (specConcept) {
              populatedSpecKeys.add(specConcept);
            }
          }
        }
      }
    }
  }

  return collector;
}

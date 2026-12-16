import type { MyCoverProductConfig } from './mycover-types';

export const MYCOVER_BASE_URL = 'https://v2.api.mycover.ai/v2';

export const MYCOVER_STATES_UTILITY_ID = 'e55de863-7d98-4236-bd61-40328cd7f7fc';
export const MYCOVER_DEVICE_TYPES_UTILITY_ID =
  '4211e856-3ca5-4d8c-9c3c-3d26fdda4ee2';
export const MYCOVER_DEVICE_COLORS_UTILITY_ID =
  '7ebc1db1-b151-4477-b356-3c30855b7e03';

/** Known product configs — avoids API calls just to get provider name & rules */
export const MYCOVER_PRODUCTS: Record<string, MyCoverProductConfig> = {
  'eec0711c-1e4a-453b-a26c-2726e0a1a7cc': {
    name: 'Gadget Cover V2',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 100_000,
    rate: 0.05,
    category: 'gadget',
  },
  '5776bfc5-a387-4980-8ca4-708c0f083314': {
    name: 'Laptop Insurance (Basic)',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 10_000,
    rate: 0.05,
    category: 'laptop',
  },
  '5886bfc5-a387-4980-8ca4-708c0f083325': {
    name: 'Laptop Insurance (Standard)',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 10_000,
    rate: 0.07,
    category: 'laptop',
  },
  '4ee0455d-2ffb-4b3b-8849-935d6269d9ad': {
    name: 'PrimeProtect Plus',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 100_000,
    fixedPremium: 30_000,
    category: 'gadget',
  },
  '1bd9437e-3654-49fc-88bb-ef270cd64c21': {
    name: 'FlexiGuard Mini',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 100_000,
    fixedPremium: 4_000,
    category: 'gadget',
  },
  '46240c74-fc6f-42f5-a0d2-66800b22d9aa': {
    name: 'Device Cover',
    providerName: 'Coronation Insurance Plc',
    minAmount: 100_000,
    rate: 0.05,
    category: 'gadget',
  },
  '88e7008e-0cb6-4559-a146-ee2bb9770c71': {
    name: 'FlexiGuard',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 100_000,
    fixedPremium: 8_000,
    category: 'gadget',
  },
  'ba773a8f-2072-4fa2-a8fb-bc7e0ab1e7b3': {
    name: 'PrimeProtect',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 100_000,
    fixedPremium: 16_000,
    category: 'gadget',
  },
  '01d11296-8f05-4ca6-9f8b-cb49d1e8b035': {
    name: 'FlexiGuard Plus',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 100_000,
    fixedPremium: 12_000,
    category: 'gadget',
  },
  'ffb0711c-1e4a-453b-a26c-2726e0a1a7bb': {
    name: 'Gadget Cover',
    providerName: 'Sovereign Trust Insurance Plc',
    minAmount: 100_000,
    rate: 0.05,
    category: 'gadget',
  },
};

const MYCOVER_COLOR_MAP: [RegExp, string][] = [
  [/black|obsidian|graphite|space\s*black|midnight|titanium\s*black/i, 'Black'],
  [/white|starlight|silver|titanium\s*white|pearl/i, 'White'],
  [/blue|sierra|navy|pacific|cobalt|ultramarine/i, 'Blue'],
  [/gold|champagne|desert/i, 'Gold'],
  [/silver|natural\s*titanium|grey|gray|space\s*gray|slate/i, 'Grey'],
  [/green|alpine|emerald|sage|mint/i, 'Green'],
  [/red|crimson|product/i, 'Red'],
  [/purple|lavender|violet|lilac/i, 'Purple'],
  [/pink|rose/i, 'Pink'],
  [/yellow|amber/i, 'Yellow'],
  [/orange|coral|bronze|copper/i, 'Orange'],
  [/brown/i, 'Brown'],
];

export function normalizeMyCoverDeviceMake(make?: string | null): string {
  const trimmed = (make ?? '').trim();
  if (!trimmed) return 'Apple';
  if (/^hp$/i.test(trimmed)) return 'HP Inc';
  if (/^lg$/i.test(trimmed)) return 'LG Electronics';
  if (/^mi$/i.test(trimmed)) return 'Xiaomi';
  return trimmed.length >= 3 ? trimmed : `${trimmed} Device`;
}

export function normalizeMyCoverDeviceColor(color?: string | null): string {
  const trimmed = color?.trim();
  if (!trimmed) {
    return 'Black';
  }
  for (const [pattern, normalized] of MYCOVER_COLOR_MAP) {
    if (pattern.test(trimmed)) {
      return normalized;
    }
  }
  return trimmed;
}

/**
 * Estimate insurance premium for UI display (actual premium is returned by
 * MyCover in the purchase response `amount` field).
 */
export function estimateInsurancePremium(itemValue: number): {
  estimated: number;
  range: { min: number; max: number };
} {
  const rate = 0.05;
  const rounded = Math.round(itemValue * rate);

  return {
    estimated: rounded,
    range: {
      min: rounded,
      max: rounded,
    },
  };
}

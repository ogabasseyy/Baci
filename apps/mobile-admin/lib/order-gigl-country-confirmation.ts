import { COUNTRIES } from '@/constants/countries';
import { isNigerianState } from './is-nigerian-state';

const COUNTRY_NAME_ALIASES: Record<string, string> = {
  ae: 'AE',
  gb: 'GB',
  'great britain': 'GB',
  ng: 'NG',
  nga: 'NG',
  nigeria: 'NG',
  uae: 'AE',
  uk: 'GB',
  'united arab emirates': 'AE',
  'united kingdom': 'GB',
  'united states': 'US',
  'united states of america': 'US',
  us: 'US',
  usa: 'US',
};

function resolveCanonicalCountryCode(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  const alias = COUNTRY_NAME_ALIASES[lower];
  if (alias) return alias;
  const upper = trimmed.toUpperCase();
  const matched = COUNTRIES.find(
    (entry) => entry.code === upper || entry.name.toLowerCase() === lower
  );
  if (matched) return matched.code;
  if (/^[a-z]{2}$/.test(lower)) return upper;
  return undefined;
}

function isNigeriaToken(raw: string): boolean {
  return ['ng', 'nga', 'nigeria'].includes(raw.trim().toLowerCase());
}

export const ORDER_GIGL_COUNTRY_ERROR =
  'Select a shipping country or pick a place with a country to get a quote.';

export interface OrderGiglCountryFields {
  country?: string | null;
  countryCode?: string | null;
  state?: string | null;
}

function trimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function hasConflictingOrderGiglCountry(
  address?: Pick<OrderGiglCountryFields, 'country' | 'countryCode'>
): boolean {
  const country = trimmedString(address?.country);
  const countryCode = trimmedString(address?.countryCode);
  if (!country || !countryCode) return false;

  const countryIsNg = isNigeriaToken(country);
  const codeIsNg = isNigeriaToken(countryCode);
  if (countryIsNg !== codeIsNg) return true;

  const nameCode = resolveCanonicalCountryCode(country);
  const codeCode = resolveCanonicalCountryCode(countryCode);
  return Boolean(nameCode && codeCode && nameCode !== codeCode);
}

export function needsOrderGiglCountryConfirmation(
  address?: OrderGiglCountryFields,
  countryUnconfirmed = false
): boolean {
  if (countryUnconfirmed || hasConflictingOrderGiglCountry(address)) {
    return true;
  }
  const country = trimmedString(address?.country);
  const countryCode = trimmedString(address?.countryCode);
  const state = trimmedString(address?.state);
  const missingCountry = !country && !countryCode;
  return missingCountry && Boolean(state) && !isNigerianState(state);
}

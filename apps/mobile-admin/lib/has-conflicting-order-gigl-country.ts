import { COUNTRIES } from '@/constants/countries';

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

function trimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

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

export interface OrderGiglCountryMetadata {
  country?: string | null;
  countryCode?: string | null;
}

export function hasConflictingOrderGiglCountry(
  address?: OrderGiglCountryMetadata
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

import type { RegisteredAddress } from '@baci/shared';
import { normalizeCountryCode } from './normalize-country-code';

export interface StructuredPostalAddress {
  street?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
}

const STANDALONE_POSTAL_CODE =
  /^(?:\d{4,10}(?:-\d{4})?|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})$/i;
const TRAILING_NUMERIC_POSTAL = /^(.+?)\s+(\d{4,10}(?:-\d{4})?)$/;
const TRAILING_ALPHANUMERIC_POSTAL =
  /^(.+?)\s+([A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})$/i;

function normalizeText(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function normalizeCountry(
  country: string | null | undefined,
  fallbackCountry?: string | null
): string | undefined {
  const candidates = [country, fallbackCountry];
  for (const candidate of candidates) {
    const trimmed = normalizeText(candidate);
    if (!trimmed) continue;
    return normalizeCountryCode(trimmed) ?? trimmed;
  }
  return undefined;
}

function splitRegionAndPostal(segment: string): {
  region?: string;
  postalCode?: string;
} {
  const trimmed = segment.trim();
  if (!trimmed) {
    return {};
  }

  if (STANDALONE_POSTAL_CODE.test(trimmed)) {
    return { postalCode: trimmed.toUpperCase() };
  }

  const numericMatch = TRAILING_NUMERIC_POSTAL.exec(trimmed);
  if (numericMatch) {
    return {
      region: numericMatch[1].trim() || undefined,
      postalCode: numericMatch[2].trim(),
    };
  }

  const alphaMatch = TRAILING_ALPHANUMERIC_POSTAL.exec(trimmed);
  if (alphaMatch) {
    return {
      region: alphaMatch[1].trim() || undefined,
      postalCode: alphaMatch[2].trim().toUpperCase(),
    };
  }

  return { region: trimmed };
}

/**
 * Parses a comma-separated free-form business address into structured
 * Schema.org PostalAddress components.
 */
export function parseBusinessAddress(
  businessAddress: string | null | undefined,
  fallbackCountry?: string | null
): StructuredPostalAddress | undefined {
  const raw = normalizeText(businessAddress);
  if (!raw) {
    return undefined;
  }

  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return undefined;
  }

  let parsedCountry: string | undefined;
  if (parts.length >= 2) {
    const lastPart = parts[parts.length - 1];
    const resolvedCountry = normalizeCountryCode(lastPart);
    if (resolvedCountry) {
      parsedCountry = resolvedCountry;
      parts.pop();
    }
  }

  let postalCode: string | undefined;
  if (parts.length >= 2) {
    const lastPart = parts[parts.length - 1];
    if (STANDALONE_POSTAL_CODE.test(lastPart)) {
      postalCode = lastPart.toUpperCase();
      parts.pop();
    }
  }

  let street: string | undefined;
  let city: string | undefined;
  let state: string | undefined;

  if (parts.length === 1) {
    street = parts[0];
  } else if (parts.length === 2) {
    street = parts[0];
    const second = splitRegionAndPostal(parts[1]);
    city = second.region;
    postalCode = postalCode ?? second.postalCode;
  } else if (parts.length >= 3) {
    const last = splitRegionAndPostal(parts[parts.length - 1]);
    state = last.region;
    postalCode = postalCode ?? last.postalCode;
    city = parts[parts.length - 2];
    street = parts.slice(0, -2).join(', ');
  }

  const country = normalizeCountry(parsedCountry, fallbackCountry);

  const result: StructuredPostalAddress = {
    ...(street ? { street } : {}),
    ...(city ? { city } : {}),
    ...(state ? { state } : {}),
    ...(postalCode ? { postalCode } : {}),
    ...(country ? { country } : {}),
  };

  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Resolves a structured PostalAddress from `registered_address` (preferred)
 * or parses free-form `business_address` as fallback.
 */
export function resolveStructuredStoreAddress(input: {
  registeredAddress?: RegisteredAddress | null;
  businessAddress?: string | null;
  country?: string | null;
}): StructuredPostalAddress | undefined {
  const reg = input.registeredAddress;
  if (reg) {
    const street = normalizeText(reg.street);
    const city = normalizeText(reg.city);
    const state = normalizeText(reg.state);
    const postalCode = normalizeText(reg.postal_code);
    const country = normalizeCountry(reg.country, input.country);

    if (street || city || state || postalCode) {
      return {
        ...(street ? { street } : {}),
        ...(city ? { city } : {}),
        ...(state ? { state } : {}),
        ...(postalCode ? { postalCode } : {}),
        ...(country ? { country } : {}),
      };
    }
  }

  return parseBusinessAddress(input.businessAddress, input.country);
}

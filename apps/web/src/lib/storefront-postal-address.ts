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

/**
 * Common subnational state/province abbreviations that collide with ISO-2
 * country codes (for example US `CA`/`DE`/`GA`/`IN` vs Canada/Germany/Gabon/
 * India, or AU `SA` vs Saudi Arabia). Checked against the supplied fallback
 * country before interpreting a trailing segment as an explicit country.
 */
const SUBNATIONAL_REGION_CODES_BY_COUNTRY: Readonly<
  Record<string, ReadonlySet<string>>
> = {
  US: new Set(
    'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR VI GU AS MP'.split(
      ' '
    )
  ),
  CA: new Set('AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' ')),
  AU: new Set('ACT NSW NT QLD SA TAS VIC WA'.split(' ')),
  BR: new Set(
    'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(
      ' '
    )
  ),
};

function isFallbackCountryRegionAbbreviation(
  segment: string,
  fallbackCountryCode: string | null,
  previousSegment?: string
): boolean {
  if (!fallbackCountryCode) {
    return false;
  }

  const regions = SUBNATIONAL_REGION_CODES_BY_COUNTRY[fallbackCountryCode];
  if (!regions?.has(segment.trim().toUpperCase())) {
    return false;
  }

  // If the preceding segment already carries a postal code (e.g.
  // "123 Main St, Toronto, ON M5H 2N2, CA"), treat the trailing segment as an
  // explicit country rather than a state/province abbreviation.
  if (previousSegment && splitRegionAndPostal(previousSegment).postalCode) {
    return false;
  }

  return true;
}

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

  const normalizedFallbackCountry = normalizeCountryCode(fallbackCountry);

  let parsedCountry: string | undefined;
  if (parts.length >= 2) {
    const lastPart = parts[parts.length - 1];
    const previousPart = parts[parts.length - 2];
    const resolvedCountry = isFallbackCountryRegionAbbreviation(
      lastPart,
      normalizedFallbackCountry,
      previousPart
    )
      ? null
      : normalizeCountryCode(lastPart);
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

  const STREET_ADDRESS_PATTERN =
    /\d|\b(?:st|street|rd|road|ave|avenue|blvd|boulevard|dr|drive|ln|lane|ct|court|cl|close|cres|crescent|way|pl|place|plaza|sq|square|ter|terrace|pkwy|parkway|hwy|highway|exp|expressway|plot|block|suite|ste|unit|floor|fl|bldg|building|house|mall|centre|center|complex|tower|estate|layout|phase|market|village|shop)\b/i;

  let street: string | undefined;
  let city: string | undefined;
  let state: string | undefined;

  if (parts.length === 1) {
    if (parsedCountry && !STREET_ADDRESS_PATTERN.test(parts[0])) {
      city = parts[0];
    } else {
      street = parts[0];
    }
  } else if (parts.length === 2) {
    const second = splitRegionAndPostal(parts[1]);
    postalCode = postalCode ?? second.postalCode;
    if (parsedCountry && !STREET_ADDRESS_PATTERN.test(parts[0])) {
      city = parts[0];
      state = second.region;
    } else {
      street = parts[0];
      city = second.region;
    }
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

/**
 * Resolves a merchant address (explicit structured input, single-line street
 * string fallback, or trust profile registered/business address) into a
 * sanitized Schema.org `PostalAddress` object.
 */
export function buildLocalBusinessPostalAddress(input: {
  address?: StructuredPostalAddress;
  country?: string | null;
  registeredAddress?: RegisteredAddress | null;
  businessAddress?: string | null;
}): Record<string, string> | undefined {
  const resolvedAddress = input.address
    ? !input.address.city &&
      !input.address.state &&
      !input.address.postalCode &&
      input.address.street
      ? (parseBusinessAddress(
          input.address.street,
          input.address.country ?? input.country
        ) ?? input.address)
      : input.address
    : resolveStructuredStoreAddress({
        registeredAddress: input.registeredAddress,
        businessAddress: input.businessAddress,
        country: input.country,
      });

  if (!resolvedAddress) {
    return undefined;
  }

  const normalizedCountry =
    normalizeCountryCode(resolvedAddress.country) ||
    resolvedAddress.country?.trim() ||
    normalizeCountryCode(input.country) ||
    input.country?.trim() ||
    undefined;

  // Return raw JSON-LD data strings; safeJsonLdStringify handles script-context
  // escaping at render time so `&` and apostrophes are not double-encoded.
  return {
    '@type': 'PostalAddress',
    ...(resolvedAddress.street?.trim() && {
      streetAddress: resolvedAddress.street.trim(),
    }),
    ...(resolvedAddress.city?.trim() && {
      addressLocality: resolvedAddress.city.trim(),
    }),
    ...(resolvedAddress.state?.trim() && {
      addressRegion: resolvedAddress.state.trim(),
    }),
    ...(resolvedAddress.postalCode?.trim() && {
      postalCode: resolvedAddress.postalCode.trim(),
    }),
    ...(normalizedCountry && {
      addressCountry: normalizedCountry,
    }),
  };
}

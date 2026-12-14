const US_STATE_AND_DC_SUFFIXES = [
  'AL',
  'AK',
  'AZ',
  'AR',
  'CA',
  'CO',
  'CT',
  'DE',
  'DC',
  'FL',
  'GA',
  'HI',
  'ID',
  'IL',
  'IN',
  'IA',
  'KS',
  'KY',
  'LA',
  'ME',
  'MD',
  'MA',
  'MI',
  'MN',
  'MS',
  'MO',
  'MT',
  'NE',
  'NV',
  'NH',
  'NJ',
  'NM',
  'NY',
  'NC',
  'ND',
  'OH',
  'OK',
  'OR',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VT',
  'VA',
  'WA',
  'WV',
  'WI',
  'WY',
] as const;

const US_OPTIONAL_TERRITORY_SUFFIXES = new Set(['AS', 'GU', 'MP', 'PR', 'VI']);

const AU_SUBDIVISION_SUFFIXES = [
  'ACT',
  'NSW',
  'NT',
  'QLD',
  'SA',
  'TAS',
  'VIC',
  'WA',
] as const;

const JP_PREFECTURE_SUFFIXES: readonly string[] = Array.from(
  { length: 47 },
  (_, index) => String(index + 1).padStart(2, '0')
);

const REGIONAL_SUFFIXES_BY_COUNTRY: Record<string, readonly string[]> = {
  US: US_STATE_AND_DC_SUFFIXES,
  AU: AU_SUBDIVISION_SUFFIXES,
  JP: JP_PREFECTURE_SUFFIXES,
};

/**
 * Returns the canonical non-overlapping ISO 3166-2 `DefinedRegion.addressRegion`
 * suffixes for Google's regional `OfferShippingDetails` countries (US, AU, JP),
 * appending any explicitly configured US inhabited territories (`PR`, `VI`, etc.)
 * and returning `null` if `configuredSuffixes` contains an unrecognized code.
 */
export function resolveGoogleRegionalShippingSubdivisionSuffixes(
  countryCode: string,
  configuredSuffixes: Iterable<string> = []
): string[] | null {
  const country = countryCode.trim().toUpperCase();
  const baseSuffixes = REGIONAL_SUFFIXES_BY_COUNTRY[country];
  if (!baseSuffixes) {
    return null;
  }

  const baseSet = new Set<string>(baseSuffixes);
  const expanded = [...baseSuffixes];

  for (const rawSuffix of configuredSuffixes) {
    const suffix = rawSuffix.trim().toUpperCase();
    if (baseSet.has(suffix)) {
      continue;
    }
    if (country === 'US' && US_OPTIONAL_TERRITORY_SUFFIXES.has(suffix)) {
      baseSet.add(suffix);
      expanded.push(suffix);
      continue;
    }
    return null;
  }

  return expanded;
}

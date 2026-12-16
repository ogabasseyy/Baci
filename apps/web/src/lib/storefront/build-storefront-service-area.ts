export type StorefrontServiceArea =
  | { '@type': 'Country'; name: string }
  | [{ '@type': 'City'; name: 'Lagos' }, { '@type': 'Country'; name: string }];

/** Normalize merchant country and return Ogabassey Lagos + Country areaServed policy. */
export function buildStorefrontServiceArea(
  isOgabassey: boolean,
  country?: string | null
): StorefrontServiceArea {
  const countryCode = country?.trim() || 'NG';
  if (isOgabassey && countryCode.toUpperCase() === 'NG') {
    return [
      { '@type': 'City', name: 'Lagos' },
      { '@type': 'Country', name: countryCode },
    ];
  }
  return { '@type': 'Country', name: countryCode };
}

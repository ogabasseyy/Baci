const TRACKING_PARAM_NAMES = new Set([
  'fbclid',
  'gclid',
  'gclsrc',
  'dclid',
  'msclkid',
  'srsltid',
]);

export function stripTrackingParams(searchParams: URLSearchParams) {
  for (const key of Array.from(searchParams.keys())) {
    if (TRACKING_PARAM_NAMES.has(key) || key.startsWith('utm_')) {
      searchParams.delete(key);
    }
  }
}

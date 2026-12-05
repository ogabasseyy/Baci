const MANUFACTURERS = new Map([
  ['apple', 'apple.com'],
  ['samsung', 'samsung.com'],
  ['google', 'google.com'],
  ['xiaomi', 'mi.com'],
  ['redmi', 'mi.com'],
  ['poco', 'po.co'],
  ['realme', 'realme.com'],
  ['itel', 'itel-life.com'],
  ['lenovo', 'lenovo.com'],
  ['hp', 'hp.com'],
  ['dell', 'dell.com'],
  ['sony', 'sony.com'],
  ['asus', 'asus.com'],
  ['lg', 'lg.com'],
  ['oneplus', 'oneplus.com'],
  ['oppo', 'oppo.com'],
  ['tecno', 'tecno-mobile.com'],
  ['infinix', 'infinixmobility.com'],
]);
const DOMAINS = [...new Set(MANUFACTURERS.values())];

export function getEkaetteManufacturerDomain(brand: string | null | undefined) {
  return MANUFACTURERS.get(brand?.trim().toLowerCase() ?? '');
}

export function isEkaetteManufacturerHost(hostname: string, expected?: string) {
  return (expected ? [expected] : DOMAINS).some(
    (domain) => hostname === domain || hostname.endsWith(`.${domain}`)
  );
}

import { MANUFACTURERS } from './ekaette-manufacturer-domain-map';

const DOMAINS = [...new Set(MANUFACTURERS.values())];

export function isEkaetteManufacturerHost(hostname: string, expected?: string) {
  return (expected ? [expected] : DOMAINS).some(
    (domain) => hostname === domain || hostname.endsWith(`.${domain}`)
  );
}

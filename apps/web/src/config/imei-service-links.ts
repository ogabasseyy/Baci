import type { ImeiServiceTierKey } from '@baci/shared/imei';

// Kept separate from landing-page copy so the checker only bundles the links.
export const IMEI_SERVICE_LINKS = {
  'sim-lock': 'simLock',
  blacklist: 'blacklist',
  'phone-model': 'basic',
} as const satisfies Record<string, ImeiServiceTierKey>;

export function getLinkedImeiService(hash: string) {
  const slug = hash.slice(1).trim().toLowerCase();
  return hash.startsWith('#') && Object.hasOwn(IMEI_SERVICE_LINKS, slug)
    ? IMEI_SERVICE_LINKS[slug as keyof typeof IMEI_SERVICE_LINKS]
    : null;
}

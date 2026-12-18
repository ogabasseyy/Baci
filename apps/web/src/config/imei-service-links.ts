import type { ImeiServiceTierKey } from '@baci/shared/imei';

// Kept separate from landing-page copy so the checker only bundles the links.
export const IMEI_SERVICE_LINKS = {
  'sim-lock': 'simLock',
  blacklist: 'blacklist',
  'phone-model': 'basic',
  icloud: 'icloud',
  samsung: 'samsung',
  'tecno-infinix-itel': 'transsion',
} as const satisfies Record<string, ImeiServiceTierKey>;

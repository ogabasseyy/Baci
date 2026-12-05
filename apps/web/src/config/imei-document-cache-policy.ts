import { IMEI_SERVICE_LINKS } from './imei-service-links';

export const IMEI_DOCUMENT_CACHE_POLICY = {
  hostname: 'ogabassey.com',
  paths: new Set([
    '/imei-check',
    ...Object.keys(IMEI_SERVICE_LINKS).map((slug) => `/imei-check/${slug}`),
  ]),
} as const;

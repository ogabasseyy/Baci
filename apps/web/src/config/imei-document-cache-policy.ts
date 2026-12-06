import { IMEI_SERVICE_LINKS } from './imei-service-links';

export const IMEI_DOCUMENT_CACHE_POLICY = {
  hostname: 'ogabassey.com',
  // Cloudflare's matching rule excludes these same router request headers.
  routerHeaders: [
    'rsc',
    'next-url',
    'next-router-prefetch',
    'next-router-state-tree',
    'next-router-segment-prefetch',
  ],
  paths: new Set([
    '/imei-check',
    ...Object.keys(IMEI_SERVICE_LINKS).map((slug) => `/imei-check/${slug}`),
  ]),
} as const;

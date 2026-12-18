import { IMEI_DOCUMENT_CACHE_POLICY } from './imei-document-cache-policy';

export const OGABASSEY_UTILITY_DOCUMENT_CACHE_POLICY = {
  hostname: 'ogabassey.com',
  routerHeaders: IMEI_DOCUMENT_CACHE_POLICY.routerHeaders,
  paths: new Set(['/swap', '/repairs']),
} as const;

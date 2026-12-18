import { expect, it } from 'vitest';
import { IMEI_DOCUMENT_CACHE_POLICY } from './imei-document-cache-policy';
import { OGABASSEY_UTILITY_DOCUMENT_CACHE_POLICY } from './ogabassey-utility-document-cache-policy';

it('limits shared utility caching to canonical Ogabassey /swap and /repairs documents', () => {
  expect(OGABASSEY_UTILITY_DOCUMENT_CACHE_POLICY.hostname).toBe(
    'ogabassey.com'
  );
  expect([...OGABASSEY_UTILITY_DOCUMENT_CACHE_POLICY.paths].sort()).toEqual([
    '/repairs',
    '/swap',
  ]);
  expect(OGABASSEY_UTILITY_DOCUMENT_CACHE_POLICY.routerHeaders).toEqual(
    IMEI_DOCUMENT_CACHE_POLICY.routerHeaders
  );
});

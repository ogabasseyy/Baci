import { expect, it } from 'vitest';
import { IMEI_DOCUMENT_CACHE_POLICY } from './imei-document-cache-policy';

it('limits shared caching to the seven canonical Ogabassey IMEI documents', () => {
  expect(IMEI_DOCUMENT_CACHE_POLICY.hostname).toBe('ogabassey.com');
  expect([...IMEI_DOCUMENT_CACHE_POLICY.paths].sort()).toEqual([
    '/imei-check',
    '/imei-check/blacklist',
    '/imei-check/icloud',
    '/imei-check/phone-model',
    '/imei-check/samsung',
    '/imei-check/sim-lock',
    '/imei-check/tecno-infinix-itel',
  ]);
});

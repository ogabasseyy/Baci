// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { searchCheckoutRef } from './search-checkout-ref';

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

it('discards a prior click after consent is withdrawn and granted away from search', () => {
  const setConsent = (analytics: boolean, timestamp: string) =>
    localStorage.setItem(
      'baci-cookie-consent',
      JSON.stringify({
        necessary: true,
        analytics,
        marketing: false,
        functional: false,
        timestamp,
      })
    );
  const id = `sc_${crypto.randomUUID()}`;
  const key = 'baci:search-click:shop';
  const timestamp = '2026-12-18T10:00:00.000Z';
  setConsent(true, timestamp);
  searchCheckoutRef('shop', id);
  expect(searchCheckoutRef('shop')).toEqual({ searchClickId: id });
  setConsent(false, '2026-12-18T10:01:00.000Z');
  setConsent(true, '2026-12-18T10:02:00.000Z');
  expect(searchCheckoutRef('shop')).toEqual({});
  expect(sessionStorage.getItem(key)).toBeNull();
});

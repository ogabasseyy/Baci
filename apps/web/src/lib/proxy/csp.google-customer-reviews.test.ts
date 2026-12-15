import { expect, it } from 'vitest';
import { generateCSP } from './csp';

it('permits only the Google survey loader and module paths for Ogabassey storefront documents', () => {
  const policy = (
    host: string,
    route: 'storefront' | 'admin' | 'auth' | 'api' = 'storefront',
    path = '/order-success'
  ) => generateCSP(route, false, undefined, path, undefined, false, host);
  for (const path of [
    '/order-success',
    '/checkout',
    '/smartphones/iphone-13',
  ]) {
    const sources = policy('ogabassey.com', 'storefront', path)
      .split(';')
      .find((x) => x.trim().startsWith('script-src '))
      ?.split(' ')
      .filter((x) => x.includes('apis.google.com'));
    expect(sources).toEqual([
      'https://apis.google.com/js/platform.js',
      'https://apis.google.com/_/scs/abc-static/',
    ]);
  }
  for (const host of [
    'other.com',
    'ogabassey.com.example.org',
    'shop.ogabassey.com',
    '',
  ])
    expect(policy(host)).not.toContain('https://apis.google.com');
  for (const route of ['admin', 'auth', 'api'] as const)
    expect(policy('ogabassey.com', route)).not.toContain(
      'https://apis.google.com'
    );
});

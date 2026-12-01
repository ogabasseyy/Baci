import { expect, it } from 'vitest';
import { generateCSP } from './csp';

function directive(policy: string, name: string): string | undefined {
  return policy
    .split('; ')
    .find((entry) => entry === name || entry.startsWith(`${name} `));
}

it('allows Snapchat pixel framing only in storefront frame-src', () => {
  expect(directive(generateCSP('storefront', false), 'frame-src')).toContain(
    'https://tr.snapchat.com'
  );
  for (const routeType of ['admin', 'auth', 'api'] as const) {
    expect(generateCSP(routeType, false)).not.toContain(
      'https://tr.snapchat.com'
    );
  }
});

import { expect, it } from 'vitest';
import { reconnectIntentCookie } from './reconnect-intent-cookie';

it('uses a host-only cookie name for the short-lived reconnect intent', () => {
  expect(reconnectIntentCookie).toBe('__Host-baci-builder-reconnect-intent');
});

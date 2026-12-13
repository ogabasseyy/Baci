import { afterEach, expect, it, vi } from 'vitest';
import { isOxygenPhoneHandoffAvailable } from './phone-handoff-availability';

vi.mock('server-only', () => ({}));

afterEach(() => {
  vi.unstubAllEnvs();
});

it('reports false when runtime connection is missing', () => {
  expect(isOxygenPhoneHandoffAvailable(null)).toBe(false);
});

it('reports true when durable phone handoff configuration is present', () => {
  expect(
    isOxygenPhoneHandoffAvailable({
      phoneConfiguration: {
        environment: 'production',
        origin: 'https://usebaci.com',
        key: 'a'.repeat(64),
        hosts: new Set(['selfie.example']),
      },
    })
  ).toBe(true);
});

it('reports false in production when durable phoneConfiguration is null', () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_OXYGEN_LOCAL_CHECKOUT', 'true');
  expect(isOxygenPhoneHandoffAvailable({ phoneConfiguration: null })).toBe(
    false
  );
});

it('reports true in local development checkout mode even without durable config', () => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('NEXT_PUBLIC_OXYGEN_LOCAL_CHECKOUT', 'true');
  expect(isOxygenPhoneHandoffAvailable({ phoneConfiguration: null })).toBe(
    true
  );
});

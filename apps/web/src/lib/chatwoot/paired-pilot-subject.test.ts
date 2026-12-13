import { createHmac } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { pairedPilotSubject } from './paired-pilot-subject';

afterEach(() => vi.unstubAllEnvs());
it('binds a short-lived operator grant to a confirmed email shopper and their exact customer record', () => {
  const key = 'a'.repeat(48);
  const subject = 'b'.repeat(64);
  const user = { id: 'user', email_confirmed_at: '2026-01-01' };
  vi.stubEnv('EKAETTE_CONTINUITY_KEYS', JSON.stringify({ shop: key }));
  function issue(seconds: number) {
    const expires = Math.floor(Date.now() / 1000) + seconds;
    const proof = createHmac('sha256', key)
      .update(
        JSON.stringify([
          'paired:v1',
          'shop',
          user.id,
          'customer',
          subject,
          expires,
        ])
      )
      .digest('hex');
    vi.stubEnv(
      'EKAETTE_CONTINUITY_PILOTS',
      JSON.stringify({ shop: { subject, expires, proof } })
    );
  }
  issue(300);
  expect(pairedPilotSubject('shop', user, 'customer')).toBe(subject);
  expect(pairedPilotSubject('shop', user, 'other')).toBeUndefined();
  expect(
    pairedPilotSubject('shop', { id: 'user' }, 'customer')
  ).toBeUndefined();
  expect(
    pairedPilotSubject(
      'shop',
      { ...user, phone_confirmed_at: '2026-01-01' },
      'customer'
    )
  ).toBeUndefined();
  for (const seconds of [-60, 3700]) {
    issue(seconds);
    expect(pairedPilotSubject('shop', user, 'customer')).toBeUndefined();
  }
});

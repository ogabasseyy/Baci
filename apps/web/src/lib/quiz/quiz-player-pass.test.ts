import { createHmac, randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { issueQuizPlayerPass } from './quiz-player-pass';

it('signs a seven-day pass with event-scoped email and device binding', () => {
  const secret = randomBytes(32).toString('hex');
  const subject = {
    eventId: 'event-a',
    userId: 'user-a',
    merchantId: 'merchant-a',
    customerId: 'customer-a',
    roomId: 'room-a',
    roomIndex: 0,
    leaderboardUsername: 'Player',
    mode: 'live' as const,
    normalizedEmail: 'player@example.test',
    emailIdentityRevision: 12,
  };
  const fingerprint = 'synthetic-fingerprint';
  const issuedAtMs = 1_800_000_000_000;
  const mac = (text: string) =>
    createHmac('sha256', secret).update(text).digest('base64url');
  const { pass, expiresAtMs } = issueQuizPlayerPass(
    subject,
    'device',
    fingerprint,
    secret,
    issuedAtMs
  );
  const [version, encoded, signature] = pass.split('.');
  expect(version).toBe('bqp1');
  expect(signature).toBe(mac(`${version}.${encoded}`));
  expect(expiresAtMs).toBe(issuedAtMs + 7 * 86_400_000);
  const { normalizedEmail, ...identity } = subject;
  expect(
    JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
  ).toEqual({
    ...identity,
    deviceHash: 'device',
    issuedAtMs,
    expiresAtMs,
    deviceBinding: mac(`fingerprint:${fingerprint}`),
    emailHash: mac(`email:${subject.eventId}:${normalizedEmail}`),
  });
});

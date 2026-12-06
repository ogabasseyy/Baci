import { expect, it } from 'vitest';
import { issueQuizPlayerPass } from '../../web/src/lib/quiz/quiz-player-pass';
import { verifyPlayerPass } from './verify-player-pass';

const subject = {
  userId: 'user',
  customerId: 'customer',
  merchantId: 'merchant',
  eventId: 'event',
  roomId: 'room',
  roomIndex: 0,
  mode: 'live' as const,
  leaderboardUsername: 'Player',
  normalizedEmail: 'player@example.com',
  emailIdentityRevision: 12,
};
it('accepts the origin player pass for exactly seven days and rejects unsupported versions, tampering and test events', async () => {
  const secret = 'test-secret';
  const { pass, expiresAtMs } = issueQuizPlayerPass(
    subject,
    'device',
    'fingerprint',
    secret,
    1000
  );
  expect(expiresAtMs).toBe(1000 + 7 * 86400000);
  const verified = await verifyPlayerPass(pass, secret, expiresAtMs - 1);
  expect(verified.customerId).toBe('customer');
  expect(verified).not.toHaveProperty('normalizedEmail');
  for (const altered of [
    pass.replace('bqp1', 'bqp2'),
    `${pass}x`,
    issueQuizPlayerPass(
      { ...subject, mode: 'test' },
      'device',
      'fingerprint',
      secret,
      1000
    ).pass,
  ]) {
    await expect(verifyPlayerPass(altered, secret, 1001)).rejects.toMatchObject(
      { code: 'QUIZ_PASS_INVALID' }
    );
  }
  await expect(
    verifyPlayerPass(pass, secret, expiresAtMs)
  ).rejects.toMatchObject({ code: 'QUIZ_PASS_INVALID' });
});

it('allows small future clock skew without widening the exact expiry', async () => {
  const secret = 'test-secret';
  const issuedAt = 60_000;
  const { pass, expiresAtMs } = issueQuizPlayerPass(
    subject,
    'device',
    'fingerprint',
    secret,
    issuedAt
  );
  await expect(
    verifyPlayerPass(pass, secret, issuedAt - 30_000)
  ).resolves.toMatchObject({ emailIdentityRevision: 12 });
  await expect(
    verifyPlayerPass(pass, secret, issuedAt - 30_001)
  ).rejects.toMatchObject({ code: 'QUIZ_PASS_INVALID' });
  await expect(
    verifyPlayerPass(pass, secret, expiresAtMs)
  ).rejects.toMatchObject({ code: 'QUIZ_PASS_INVALID' });
});

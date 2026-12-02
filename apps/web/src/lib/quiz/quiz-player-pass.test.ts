import { createHmac, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  hashNormalizedQuizEmail,
  normalizeQuizEmail,
  QUIZ_PLAYER_PASS_TTL_MS,
  signQuizPlayerPass,
} from './quiz-player-pass';

describe('signQuizPlayerPass', () => {
  it('signs a bqp1 HMAC-SHA256 pass with configured TTL and normalizedEmailHash', () => {
    const secret = randomBytes(32).toString('hex');
    const nowMs = 1_760_000_000_000;
    const normalizedEmailHash =
      hashNormalizedQuizEmail('A.da+quiz@googlemail.com') ?? undefined;
    const token = signQuizPlayerPass(
      {
        userId: 'user-1',
        customerId: 'cust-1',
        merchantId: '22222222-2222-4222-8222-222222222222',
        leaderboardUsername: 'Ada',
        normalizedEmailHash,
        ageVerified: true,
        nowMs,
      },
      secret
    );

    const parts = token.split('.');
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe('bqp1');
    const expectedSig = createHmac('sha256', secret)
      .update(`${parts[0]}.${parts[1]}`)
      .digest('base64url');
    expect(parts[2]).toBe(expectedSig);

    const decoded = JSON.parse(
      Buffer.from(parts[1] ?? '', 'base64url').toString('utf8')
    );
    expect(decoded.expiresAtMs).toBe(nowMs + QUIZ_PLAYER_PASS_TTL_MS);
    expect(decoded.ageVerified).toBe(true);
    expect(decoded.normalizedEmailHash).toBe(
      hashNormalizedQuizEmail('ada@gmail.com')
    );
  });

  it('normalizes Gmail aliases identically to PostgreSQL quiz_normalize_email', () => {
    expect(normalizeQuizEmail(' A.B+tag@GoogleMail.com ')).toBe('ab@gmail.com');
    expect(normalizeQuizEmail('user.name+tag@example.com')).toBe(
      'user.name+tag@example.com'
    );
    expect(normalizeQuizEmail('invalid-email')).toBeNull();
    expect(normalizeQuizEmail('...+tag@gmail.com')).toBeNull();
  });
});

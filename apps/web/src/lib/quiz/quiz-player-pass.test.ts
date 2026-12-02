import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  QUIZ_PLAYER_PASS_TTL_MS,
  signQuizPlayerPass,
} from './quiz-player-pass';

describe('signQuizPlayerPass', () => {
  it('signs a bqp1 HMAC-SHA256 pass with 30-day TTL', () => {
    const secret = 'test-secret-32-chars-minimum!!!!';
    const nowMs = 1_760_000_000_000;
    const token = signQuizPlayerPass(
      {
        userId: 'user-1',
        customerId: 'cust-1',
        merchantId: '22222222-2222-4222-8222-222222222222',
        leaderboardUsername: 'Ada',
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
  });
});

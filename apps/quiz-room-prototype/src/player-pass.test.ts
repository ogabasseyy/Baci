import { describe, expect, it } from 'vitest';
import { signQuizPlayerPass, verifyQuizPlayerPass } from './player-pass';

const SECRET = 'test-player-pass-secret-32-chars!!';

describe('quiz player pass (bqp1)', () => {
  it('signs and verifies a valid player pass', async () => {
    const nowMs = 1_760_000_000_000;
    const token = await signQuizPlayerPass(
      {
        userId: 'user-1',
        customerId: 'cust-1',
        merchantId: '22222222-2222-4222-8222-222222222222',
        leaderboardUsername: 'Ada',
        ageVerified: true,
        issuedAtMs: nowMs,
        expiresAtMs: nowMs + 60_000,
      },
      SECRET
    );

    const claims = await verifyQuizPlayerPass(token, {
      secret: SECRET,
      expectedUserId: 'user-1',
      nowMs: nowMs + 10_000,
    });
    expect(claims.customerId).toBe('cust-1');
    expect(claims.leaderboardUsername).toBe('Ada');
  });

  it('rejects expired passes, tampered signatures, and user mismatches', async () => {
    const nowMs = 1_760_000_000_000;
    const token = await signQuizPlayerPass(
      {
        userId: 'user-1',
        customerId: 'cust-1',
        merchantId: '22222222-2222-4222-8222-222222222222',
        leaderboardUsername: 'Ada',
        ageVerified: true,
        issuedAtMs: nowMs,
        expiresAtMs: nowMs + 60_000,
      },
      SECRET
    );

    await expect(
      verifyQuizPlayerPass(token, {
        secret: SECRET,
        expectedUserId: 'user-1',
        nowMs: nowMs + 60_001,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_PLAYER_PASS_EXPIRED', status: 401 });

    await expect(
      verifyQuizPlayerPass(token, {
        secret: SECRET,
        expectedUserId: 'user-2',
        nowMs: nowMs + 1_000,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_PLAYER_PASS_MISMATCH', status: 403 });

    await expect(
      verifyQuizPlayerPass(`${token}tampered`, {
        secret: SECRET,
        expectedUserId: 'user-1',
        nowMs: nowMs + 1_000,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_PLAYER_PASS_INVALID', status: 401 });
  });
});

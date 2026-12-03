import { describe, expect, it } from 'vitest';
import {
  EDGE_ATTESTATION_TTL_MS,
  issueEdgeAttestationChallenge,
  verifyEdgeAttestationChallenge,
} from './edge-attestation';

describe('edge-attestation', () => {
  const secret = 'test-attestation-secret-32-chars-min!';

  it('issues and verifies a stateless HMAC challenge within its 2-minute TTL', async () => {
    const nowMs = 1_760_000_000_000;
    const challenge = await issueEdgeAttestationChallenge({
      userId: 'user-1',
      eventId: 'evt-1',
      secret,
      nowMs,
    });

    await expect(
      verifyEdgeAttestationChallenge(challenge.nonce, {
        secret,
        expectedUserId: 'user-1',
        expectedEventId: 'evt-1',
        nowMs: nowMs + 60_000,
      })
    ).resolves.toEqual({ issuedAtMs: nowMs });

    await expect(
      verifyEdgeAttestationChallenge(challenge.nonce, {
        secret,
        expectedUserId: 'user-1',
        expectedEventId: 'evt-1',
        nowMs: nowMs + EDGE_ATTESTATION_TTL_MS + 1,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_ATTESTATION_EXPIRED', status: 401 });

    await expect(
      verifyEdgeAttestationChallenge(challenge.nonce, {
        secret,
        expectedUserId: 'user-2',
        expectedEventId: 'evt-1',
        nowMs: nowMs + 1_000,
      })
    ).rejects.toMatchObject({ code: 'QUIZ_ATTESTATION_MISMATCH', status: 403 });
  });
});

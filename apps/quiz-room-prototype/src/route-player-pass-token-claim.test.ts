import { expect, it, vi } from 'vitest';
import { runtime } from './admission.test-support';
import * as attestation from './edge-check-in-auth';
import { routePlayerPassTokenClaim } from './route-player-pass-token-claim';

const url = new URL(
  'https://example.test/api/quiz/admin/player-pass-token-claim'
);
const eventId = '11111111-1111-4111-8111-111111111111';
const userId = '22222222-2222-4222-8222-222222222222';
const checkInRequestId = '33333333-3333-4333-8333-333333333333';
const body = { eventId, userId, deviceHash: 'a'.repeat(64), checkInRequestId };
const coordinatorSecret = 'fixture-secret';

function request(input = body, secret = coordinatorSecret) {
  return new Request(url, {
    method: 'POST',
    body: JSON.stringify(input),
    headers: {
      Authorization: `Bearer ${secret}`,
      'X-Firebase-AppCheck': 'fixture-app-token',
    },
  });
}

it('checks secret and rollout flag before accepting a claim', async () => {
  const env = {
    ...runtime(),
    QUIZ_INTERNAL_COORDINATOR_SECRET: coordinatorSecret,
  };
  const verify = vi.spyOn(attestation, 'verifyAdmissionAppCheck');
  try {
    await expect(
      routePlayerPassTokenClaim(request(body, 'invalid'), url, env)
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      routePlayerPassTokenClaim(request(), url, env)
    ).rejects.toMatchObject({ status: 503 });
    expect(verify).not.toHaveBeenCalled();
  } finally {
    verify.mockRestore();
  }
});

it('binds claims to event and original account, device, and retry without sharing check-in authority', async () => {
  const env = {
    ...runtime(),
    QUIZ_INTERNAL_COORDINATOR_SECRET: coordinatorSecret,
    QUIZ_EDGE_ADMISSION_ENABLED: 'true',
  };
  const expires = Date.now() + 60_000;
  const verify = vi
    .spyOn(attestation, 'verifyAdmissionAppCheck')
    .mockResolvedValue({ jti: 'token-a', jtiExpiresAtMs: expires });
  try {
    expect((await routePlayerPassTokenClaim(request(), url, env))?.status).toBe(
      204
    );
    expect((await routePlayerPassTokenClaim(request(), url, env))?.status).toBe(
      204
    );
    await expect(
      routePlayerPassTokenClaim(
        request({ ...body, deviceHash: 'b'.repeat(64) }),
        url,
        env
      )
    ).rejects.toMatchObject({ code: 'QUIZ_APP_CHECK_REPLAY' });
    await expect(
      routePlayerPassTokenClaim(
        request({ ...body, checkInRequestId: userId }),
        url,
        env
      )
    ).rejects.toMatchObject({ code: 'QUIZ_APP_CHECK_REPLAY' });
    await expect(
      routePlayerPassTokenClaim(
        request({ ...body, userId: checkInRequestId }),
        url,
        env
      )
    ).rejects.toMatchObject({ code: 'QUIZ_APP_CHECK_REPLAY' });

    const usedForBootstrap = env.APP_CHECK_JTI.getByName(
      JSON.stringify([eventId, 'token-a'])
    );
    await expect(
      usedForBootstrap.consume('admission-reservation', expires)
    ).resolves.toBe(false);

    verify.mockResolvedValue({ jti: 'token-b', jtiExpiresAtMs: expires });
    const usedForCheckIn = env.APP_CHECK_JTI.getByName(
      JSON.stringify([eventId, 'token-b'])
    );
    await expect(
      usedForCheckIn.consume('admission-reservation', expires)
    ).resolves.toBe(true);
    await expect(
      routePlayerPassTokenClaim(request(), url, env)
    ).rejects.toMatchObject({ code: 'QUIZ_APP_CHECK_REPLAY' });
    expect(
      (
        await routePlayerPassTokenClaim(
          request({ ...body, eventId: userId }),
          url,
          env
        )
      )?.status
    ).toBe(204);
  } finally {
    verify.mockRestore();
  }
});

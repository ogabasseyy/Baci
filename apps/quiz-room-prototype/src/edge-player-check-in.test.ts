import { expect, it, vi } from 'vitest';
import { issueQuizPlayerPass } from '../../web/src/lib/quiz/quiz-player-pass';
import * as attestation from './edge-check-in-auth';
import { edgePlayerCheckIn } from './edge-player-check-in';
import * as supabase from './supabase-jwks';
import { verifyAdmissionTicket } from './ticket';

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
it.each([
  {
    status: 'active',
    opensInMs: -1000,
    endsInMs: 10000,
    passAgeMs: 0,
    canAdmit: true,
  },
  {
    status: 'active',
    opensInMs: -1000,
    endsInMs: 10000,
    passAgeMs: 7 * 86_400_000 - 5000,
    canAdmit: false,
  },
  {
    status: 'scheduled',
    opensInMs: 9 * 86_400_000,
    endsInMs: 9 * 86_400_000 + 10000,
    passAgeMs: 0,
    canAdmit: true,
  },
] as const)('binds the owner, rules and ticket lifetime for an $status room', async ({
  status,
  opensInMs,
  endsInMs,
  passAgeMs,
  canAdmit,
}) => {
  const secret = 'test-secret';
  const now = Date.now();
  const { pass, expiresAtMs: passExpiry } = issueQuizPlayerPass(
    subject,
    'device-hash',
    'fingerprint',
    secret,
    now - passAgeMs
  );
  const captured = { admissionId: 'admission', roomId: 'room', reused: true };
  const admit = vi.fn(async () => captured);
  const env = {
    SUPABASE_URL: 'https://supabase.example',
    QUIZ_TICKET_SECRET: secret,
    CUSTOMER_ADMISSION: { getByName: () => ({ admit }) },
  } as unknown as Parameters<typeof edgePlayerCheckIn>[2];
  const read = vi.fn(async () => ({
    eventId: 'event',
    merchantId: 'merchant',
    mode: 'live' as const,
    rulesVersion: 'current',
    startsAtMs: now + opensInMs,
    endsAtMs: now + endsInMs,
    maxAttempts: 1,
    status,
    maxEntrants: 2,
    deviceCap: 1,
  }));
  const auth = vi
    .spyOn(supabase, 'verifySupabaseAccessTokenWithJwks')
    .mockResolvedValue({
      userId: 'user',
      role: 'authenticated',
      expiresAtMs: Date.now() + 1000,
    });
  const attest = vi
    .spyOn(attestation, 'verifyAdmissionAppCheck')
    .mockResolvedValue({ jti: 'verified', jtiExpiresAtMs: Date.now() + 10000 });
  const send = (fingerprint: string, rules: string) =>
    edgePlayerCheckIn(
      new Request('https://edge.example/api/quiz/events/event/check-in', {
        method: 'POST',
        body: JSON.stringify({
          expectedUserId: 'user',
          platform: 'android',
          appVersion: '1',
          checkInRequestId: '99336825-72c0-4b08-b838-c4d90563a070',
          termsAccepted: true,
          acceptedRulesVersion: rules,
        }),
        headers: {
          Authorization: 'Bearer validated',
          'X-Baci-Quiz-Contract': '2',
          'X-Baci-Quiz-Player-Pass': pass,
          'X-Baci-Quiz-Device-Fingerprint': fingerprint,
        },
      }),
      'event',
      env,
      read
    );
  try {
    await expect(send('changed', 'current')).rejects.toMatchObject({
      code: 'QUIZ_DEVICE_MISMATCH',
    });
    await expect(send('fingerprint', 'previous')).rejects.toMatchObject({
      code: 'QUIZ_RULES_REQUIRED',
    });
    expect(admit).not.toHaveBeenCalled();
    if (!canAdmit) {
      await expect(send('fingerprint', 'current')).rejects.toMatchObject({
        code: 'QUIZ_PASS_INVALID',
        status: 401,
      });
      expect(admit).not.toHaveBeenCalled();
      return;
    }
    const response = await send('fingerprint', 'current');
    const result = await response.json<{ ticket: string }>();
    expect(result).toMatchObject({ ...captured, rulesVersion: 'current' });
    await expect(
      verifyAdmissionTicket(result.ticket, {
        secret,
        expectedRoomId: 'room',
        expectedDeviceHash: 'device-hash',
      })
    ).resolves.toMatchObject({
      customerId: 'customer',
      userId: 'user',
      admissionId: 'admission',
      emailIdentityRevision: 12,
      expiresAtMs: Math.min(passExpiry, now + endsInMs + 60000),
    });
    expect(admit).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: 'event',
        deviceCap: 1,
        maxEntrants: 2,
        jti: 'verified',
      })
    );
  } finally {
    auth.mockRestore();
    attest.mockRestore();
  }
});

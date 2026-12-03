import { expect, it, vi } from 'vitest';
import { issueQuizPlayerPass } from '../../web/src/lib/quiz/quiz-player-pass';
import * as attestation from './edge-check-in-auth';
import {
  edgePlayerCheckIn,
  routeEdgePlayerCheckIn,
  verifyPlayerPass,
} from './edge-player-check-in';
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

it('binds a verified bearer and device to the pass, checks current rules, then mints a room-scoped ticket from the durable admission', async () => {
  const secret = 'test-secret';
  const { pass } = issueQuizPlayerPass(
    subject,
    'device-hash',
    'fingerprint',
    secret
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
    startsAtMs: Date.now() - 1000,
    endsAtMs: Date.now() + 10000,
    maxAttempts: 1,
    status: 'active' as const,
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

it('only handles the check-in POST route and rejects a disabled cutover before reading a room', () => {
  const path = '/api/quiz/events/event/check-in';
  const request = new Request(`https://edge.example${path}`, {
    method: 'POST',
  });
  const env = {} as Parameters<typeof routeEdgePlayerCheckIn>[2];
  const room = vi.fn();

  expect(routeEdgePlayerCheckIn(request, '/health', env, room)).toBeNull();
  expect(() => routeEdgePlayerCheckIn(request, path, env, room)).toThrow(
    'Edge admission unavailable'
  );
  expect(room).not.toHaveBeenCalled();
});

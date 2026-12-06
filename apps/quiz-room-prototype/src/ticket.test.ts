import { expect, it } from 'vitest';
import { signBearerJwt, verifyBearerJwt } from './ticket';

const nowMs = 1_760_000_000_000;
const secret = 'synthetic-bearer-secret';
const viewer = {
  sub: 'viewer',
  merchantId: 'merchant',
  customerId: 'customer',
  exp: nowMs / 1000 + 60,
};

it('preserves legacy bearer merchant and customer identity without event scope', async () => {
  const token = await signBearerJwt(viewer, secret);

  await expect(
    verifyBearerJwt(`Bearer ${token}`, { nowMs, secret })
  ).resolves.toEqual({
    userId: 'viewer',
    merchantId: 'merchant',
    customerId: 'customer',
    expiresAtMs: nowMs + 60_000,
  });
});

it.each([
  { eventId: '' },
  { eventId: 'event-a', event_id: 'event-b' },
])('rejects malformed or conflicting event claims %j', async (claims) => {
  const token = await signBearerJwt({ ...viewer, ...claims }, secret);

  await expect(
    verifyBearerJwt(`Bearer ${token}`, { nowMs, secret })
  ).rejects.toMatchObject({ code: 'QUIZ_JWT_INVALID', status: 401 });
});

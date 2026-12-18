import { expect, it, vi } from 'vitest';
import { assertAdmissionTicketExpiry } from './assert-admission-ticket-expiry';

const ticket = { eventId: 'event', expiresAtMs: 1000 };
const options = { secret: 'key', nowMs: 1001 };

it('preserves the existing expiry rule without resolving archive retention', async () => {
  const readArchiveResultRetentionUntil = vi.fn();
  await expect(
    assertAdmissionTicketExpiry(ticket, {
      ...options,
      expiryGraceMs: 2,
      readArchiveResultRetentionUntil,
    })
  ).resolves.toBeUndefined();
  expect(readArchiveResultRetentionUntil).not.toHaveBeenCalled();
});

it.each([
  null,
  1001,
  Number.POSITIVE_INFINITY,
])('rejects an exhausted or missing archive deadline (%s)', async (deadline) => {
  await expect(
    assertAdmissionTicketExpiry(ticket, {
      ...options,
      readArchiveResultRetentionUntil: vi.fn().mockResolvedValue(deadline),
    })
  ).rejects.toMatchObject({ code: 'QUIZ_TICKET_EXPIRED' });
});

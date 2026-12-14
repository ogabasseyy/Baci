// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPreviewRedeemer, issuePreviewTicket } from './preview-ticket';

const actorUserId = '11111111-1111-4111-8111-111111111111';
const merchantId = '22222222-2222-4222-8222-222222222222';
const connectionId = '33333333-3333-4333-8333-333333333333';
const selection = { merchantId, buildId: actorUserId, routeId: '/' };
const grant = { actorUserId, connectionId, grantVersion: 2 };
const key = 'A'.repeat(43);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});
function fixture(advance = true) {
  const readConnection = vi.fn(async () => ({
    ...grant,
    allowedMerchantIds: [merchantId],
    scopes: ['storefront.read', 'storefront.write'],
    status: 'active',
    revokedAt: null,
    expiresAt: new Date(Date.now() + 600000).toISOString(),
  }));
  const resolveLinkedAccessToken = vi.fn(async () => 'synthetic');
  const redeem = createPreviewRedeemer(key, {
    readConnection,
    resolveLinkedAccessToken,
  });
  if (advance) vi.setSystemTime(Date.now() + 31000);
  return { redeem, readConnection, resolveLinkedAccessToken };
}
it('binds a one-use ticket to the exact route, build, target and active grant', async () => {
  const f = fixture();
  const ticket = issuePreviewTicket(key, grant, selection);
  for (const input of [
    { ...selection, routeId: '/other' },
    { ...selection, buildId: connectionId },
    { ...selection, merchantId: actorUserId },
  ]) {
    await expect(f.redeem(ticket, input)).rejects.toThrow();
  }
  await expect(f.redeem(`${ticket}x`, selection)).rejects.toThrow();
  expect(f.readConnection).not.toHaveBeenCalled();
  const result = await Promise.allSettled([
    f.redeem(ticket, selection),
    f.redeem(ticket, selection),
  ]);
  expect(result.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
  expect(f.resolveLinkedAccessToken).toHaveBeenCalledTimes(1);
});
it('rejects expired tickets, changed grant versions, revocation and removed write access', async () => {
  const f = fixture();
  const issue = () => issuePreviewTicket(key, grant, selection);
  const stale = issue();
  vi.setSystemTime(Date.now() + 31000);
  await expect(f.redeem(stale, selection)).rejects.toThrow();
  expect(f.readConnection).not.toHaveBeenCalled();
  const row = await f.readConnection();
  for (const changes of [
    { status: 'revoked' },
    { grantVersion: 3 },
    { scopes: ['storefront.read'] },
    { allowedMerchantIds: [actorUserId] },
  ]) {
    f.readConnection.mockResolvedValueOnce({ ...row, ...changes });
    await expect(f.redeem(issue(), selection)).rejects.toThrow();
  }
  expect(f.resolveLinkedAccessToken).not.toHaveBeenCalled();
});

it('rejects a previously accepted ticket after pilot restart even in the same millisecond', async () => {
  const first = fixture();
  const ticket = issuePreviewTicket(key, grant, selection);
  await first.redeem(ticket, selection);
  const restarted = fixture(false);
  await expect(restarted.redeem(ticket, selection)).rejects.toThrow(
    'PREVIEW_WARMING'
  );
  expect(restarted.readConnection).not.toHaveBeenCalled();
  vi.setSystemTime(Date.now() + 31000);
  await expect(
    restarted.redeem(issuePreviewTicket(key, grant, selection), selection)
  ).resolves.toMatchObject({ token: 'synthetic' });
});
it('consumes a ticket even on a transient grant check failure and allows a fresh launch', async () => {
  const f = fixture();
  const ticket = issuePreviewTicket(key, grant, selection);
  f.readConnection.mockRejectedValueOnce(Error('OFFLINE'));
  await expect(f.redeem(ticket, selection)).rejects.toThrow('PREVIEW_BUSY');
  await expect(f.redeem(ticket, selection)).rejects.toThrow('INVALID_TICKET');
  expect(f.readConnection).toHaveBeenCalledTimes(1);
  await expect(
    f.redeem(issuePreviewTicket(key, grant, selection), selection)
  ).resolves.toMatchObject({ token: 'synthetic' });
});

it('cannot replay across a restart when the issuing clock is ahead of the pilot', async () => {
  const first = fixture();
  const pilotTime = Date.now();
  vi.setSystemTime(pilotTime + 8000);
  const ticket = issuePreviewTicket(key, grant, selection);
  vi.setSystemTime(pilotTime);
  await expect(first.redeem(ticket, selection)).rejects.toThrow(
    'INVALID_TICKET'
  );
  expect(first.readConnection).not.toHaveBeenCalled();
  // Even if a slower network makes this ticket acceptable before restart,
  // its expiry can no longer exceed the new process’s upper bound.
  vi.setSystemTime(pilotTime + 8001);
  await first.redeem(ticket, selection);
  const next = fixture(false);
  await expect(next.redeem(ticket, selection)).rejects.toThrow(
    'PREVIEW_WARMING'
  );
  vi.setSystemTime(pilotTime + 38002);
  await expect(next.redeem(ticket, selection)).rejects.toThrow(
    'INVALID_TICKET'
  );
  expect(next.readConnection).not.toHaveBeenCalled();
});
it('keeps the restart fence with a slow issuer and admits a fresh retry once clocks clear it', async () => {
  const f = fixture(false);
  const start = Date.now();
  vi.setSystemTime(start - 5000);
  const ambiguous = issuePreviewTicket(key, grant, selection);
  vi.setSystemTime(start);
  await expect(f.redeem(ambiguous, selection)).rejects.toThrow(
    'PREVIEW_WARMING'
  );
  vi.setSystemTime(start + 31000);
  const fresh = issuePreviewTicket(key, grant, selection);
  vi.setSystemTime(start + 36000);
  await f.redeem(fresh, selection);
  expect(f.readConnection).toHaveBeenCalledOnce();
});
it('admits a fresh ticket from an issuer five seconds ahead after startup', async () => {
  const f = fixture();
  const time = Date.now() + 31000;
  vi.setSystemTime(time + 5000);
  const t = issuePreviewTicket(key, grant, selection);
  vi.setSystemTime(time);
  await f.redeem(t, selection);
});
it('keeps replay rejection at capacity and accepts fresh tickets after expiry', async () => {
  const f = fixture();
  const issue = () => issuePreviewTicket(key, grant, selection);
  const first = issue();
  await f.redeem(first, selection);
  for (let i = 1; i < 128; i++) await f.redeem(issue(), selection);
  await expect(f.redeem(first, selection)).rejects.toThrow('INVALID_TICKET');
  await expect(f.redeem(issue(), selection)).rejects.toThrow('PREVIEW_BUSY');
  const another = { ...grant, actorUserId: connectionId };
  f.readConnection.mockResolvedValueOnce({
    ...(await f.readConnection()),
    ...another,
  });
  await f.redeem(issuePreviewTicket(key, another, selection), selection);
  vi.setSystemTime(Date.now() + 26000);
  await f.redeem(issue(), selection);
});
it('distinguishes broker outages from required reauthorization', async () => {
  const f = fixture();
  for (const [message, expected] of [
    ['OFFLINE', 'PREVIEW_BUSY'],
    ['Reconnect Baci to continue.', 'INVALID_GRANT'],
  ]) {
    f.resolveLinkedAccessToken.mockRejectedValueOnce(Error(message));
    await expect(
      f.redeem(issuePreviewTicket(key, grant, selection), selection)
    ).rejects.toThrow(expected);
  }
});
it('expires prior tickets during slow worker startup without delaying fresh launches', async () => {
  const prior = fixture();
  const ticket = issuePreviewTicket(key, grant, selection);
  await prior.redeem(ticket, selection);
  const next = fixture(false);
  vi.setSystemTime(Date.now() + 45000);
  await expect(next.redeem(ticket, selection)).rejects.toThrow(
    'INVALID_TICKET'
  );
  expect(next.readConnection).not.toHaveBeenCalled();
  await next.redeem(issuePreviewTicket(key, grant, selection), selection);
});

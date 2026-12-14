// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createPreviewRedeemer, issuePreviewTicket } from './preview-ticket';

const actorUserId = '11111111-1111-4111-8111-111111111111';
const merchantId = '22222222-2222-4222-8222-222222222222';
const connectionId = '33333333-3333-4333-8333-333333333333';
const selection = { merchantId, buildId: actorUserId, routeId: '/' };
const grant = { actorUserId, connectionId, grantVersion: 2 };
const key = 'A'.repeat(43);
function fixture() {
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
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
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
  } finally {
    vi.useRealTimers();
  }
});

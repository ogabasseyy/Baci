import { expect, it, vi } from 'vitest';
import { leaseId, row, selection, setup } from './web-order-sync.test-helpers';

vi.mock('@/env', () => ({}));
it.each([
  { row: { ...row, platform: 'other' } },
  { row: { ...row, is_active: false } },
  { environment: 'production' },
  { row: { ...row, shop_id: 'oauth' } },
  { row: { ...row, marketplace_key: 'default' } },
  { row: { ...row, shop_id: ' shop-1' } },
  { row: { ...row, shop_id: 'a\0b' } },
  { row: { ...row, marketplace_key: 'é'.repeat(129) } },
  { row: { ...row, connection_method: 'oauth', jumia_authorization_id: null } },
  { row: { ...row, country_code: 'EG' } },
  { row: { ...row, orderSyncScope: 'shared' } },
  { row: { ...row, id: 'x' } },
  { credentialVersion: '01' },
  { leaseId: 'not-uuid' },
  { expiresAt: 0 },
  { expiresAt: Date.now() + 360_000 },
  { checkpoint: 'not-a-date' },
  { checkpoint: '2026-04-24T00:00:00Z' },
  { checkpoint: '2026-04-25T07:00:00Z' },
  { priorCursor: '1' },
  { priorCursor: 'bad' },
  { priorCursor: `2026-04-25T07:00:00.${'0'.repeat(300)}Z` },
  { updatedAfter: '2026-04-25T06:49:59Z' },
  { updatedAfter: '2026-04-25T07:00:01Z' },
  { updatedAfter: '2026-04-25T06:50:00.000Z' },
  { checkpoint: '2026-04-26T07:00:01Z' },
  { row: { ...row, sync_config: { orders: 'false' } } },
])('rejects malformed or unsupported selection %j before opening any credential', async (patch) => {
  const job = setup();
  job.ports.selectActiveIntegrations.mockResolvedValueOnce([
    { ...selection(), ...patch } as ReturnType<typeof selection>,
  ]);
  await expect(job.run()).rejects.toThrow('selection unavailable');
  expect(job.ports.loadCredential).not.toHaveBeenCalled();
  expect(job.ports.sendVendorRead).not.toHaveBeenCalled();
  expect(job.ports.finish_jumia_order_scheduler_cursor).not.toHaveBeenCalled();
});
it.each([
  'lease',
  'integration',
  'grant-owner',
  'provider-scope',
])('rejects duplicate/conflicting %s before processing good sibling', async (kind) => {
  const job = setup();
  const second = {
    ...selection(),
    leaseId:
      kind === 'lease' ? leaseId : 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    row: {
      ...row,
      id:
        kind === 'integration'
          ? row.id
          : '11111111-1111-4111-8111-111111111112',
      merchant_id:
        kind === 'grant-owner'
          ? '22222222-2222-4222-8222-222222222223'
          : row.merchant_id,
      shop_id: kind === 'provider-scope' ? row.shop_id : 'shop-2',
      marketplace_key: 'NG-EXPRESS',
    },
  };
  job.ports.selectActiveIntegrations.mockResolvedValueOnce([
    selection(),
    second,
  ]);
  await expect(job.run()).rejects.toThrow('selection unavailable');
  expect(job.ports.loadCredential).not.toHaveBeenCalled();
});

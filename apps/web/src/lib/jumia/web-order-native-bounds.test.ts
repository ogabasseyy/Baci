import { expect, it, vi } from 'vitest';
import {
  checkpoint,
  empty,
  leaseId,
  row,
  selection,
  setup,
} from './web-order-sync.test-helpers';

vi.mock('@/env', () => ({}));

it.each([
  null,
  '2026-04-25T12:00:00Z',
])('queries the exact issued first-floor bound without using legacy cursor %s', async (last_sync_at) => {
  const job = setup();
  const firstFloor = '2026-04-25T08:00:00Z';
  // Deliberately add a legacy field to an untrusted runtime row. It is not
  // part of the native selection contract and must not influence traversal.
  const legacyRow = { ...row, last_sync_at };
  job.ports.selectActiveIntegrations.mockResolvedValueOnce([
    {
      ...selection(),
      row: legacyRow,
      priorCursor: firstFloor,
      updatedAfter: firstFloor,
    },
  ]);
  job.reply(empty);

  expect(await job.run()).toEqual({ failed: false, stockHeld: 0 });
  const url = new URL(job.ports.sendVendorRead.mock.calls[0]?.[0] ?? '');
  expect(url.searchParams.get('updatedAfter')).toBe(firstFloor);
  expect(url.searchParams.get('updatedBefore')).toBe(checkpoint);
  expect(job.ports.attestOrderWindow).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      leaseId,
      priorCursor: firstFloor,
      updatedAfter: firstFloor,
      updatedBefore: checkpoint,
    }),
    expect.any(AbortSignal)
  );
});

it('rejects a valid legacy row without a database-issued lower window bound', async () => {
  const job = setup();
  job.ports.selectActiveIntegrations.mockResolvedValueOnce([
    {
      ...selection(),
      updatedAfter: undefined as unknown as string,
    },
  ]);
  job.reply(empty);

  await expect(job.run()).rejects.toThrow('selection unavailable');
  expect(job.ports.loadCredential).not.toHaveBeenCalled();
  expect(job.ports.sendVendorRead).not.toHaveBeenCalled();
});

import { expect, it } from 'vitest';
import { runtime } from './admission.test-support';

it('wraps a saved scan cursor to reclaim an earlier lease after a release', async () => {
  const r = runtime();
  const allocator = r.SLOT_ALLOCATOR.getByName('event');
  // Fill more grants than the 16-entry reclamation page.
  const leases = [];
  const maximum = 17 * 32;
  for (let index = 0; index < 17; index++) {
    const roomId = String(index);
    const lease = await allocator.grant('event', roomId, maximum);
    if (!lease || lease === 'retry') throw Error('missing lease');
    const room = r.ROOM_SLOT.getByName(JSON.stringify(['event', roomId]));
    for (let i = 0; i < 32; i++) await room.change(String(i), 'reserve', lease);
    leases.push({ lease, room });
  }
  expect(await allocator.grant('event', 'other', maximum)).toBe('retry');
  const first = leases.sort((a, b) =>
    a.lease.leaseId.localeCompare(b.lease.leaseId)
  )[0];
  if (!first) throw Error('missing first lease');
  await first.room.change('1', 'release');
  expect(await allocator.grant('event', 'other', maximum)).toBe('retry');
  const next = await allocator.grant('event', 'other', maximum);
  expect(next).toMatchObject({ grantedCount: 1 });
});

import { expect, it } from 'vitest';
import { runtime } from './admission.test-support';

it('fences new reservations while preserving already pending claims', async () => {
  const grant = {
    leaseId: 'lease',
    roomId: 'room',
    grantedCount: 2,
    leaseExpiresAtMs: Date.now() + 60_000,
  };
  const room = runtime().ROOM_SLOT.getByName('room');
  await expect(room.change('owner', 'reserve', grant)).resolves.toBe('pending');
  await expect(room.fence(grant)).resolves.toEqual({
    committed: 0,
    pending: 1,
  });
  await expect(room.change('new', 'reserve', grant)).resolves.toBe(
    'needs-lease'
  );
  await expect(room.change('owner', 'commit', grant)).resolves.toBe(
    'committed'
  );
});

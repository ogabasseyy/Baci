import { expect, it, vi } from 'vitest';
import { assertArchiveActivationReady } from './archive-activation';

it('requires a current authoritative decision for the exact publication', async () => {
  const rpc = vi.fn().mockResolvedValue({
    archivePublicationVersion: 'version',
    archiveReadyForActivation: true,
  });

  await expect(
    assertArchiveActivationReady(rpc, 'event', 'version')
  ).resolves.toBeUndefined();
  expect(rpc).toHaveBeenCalledWith('get_quiz_edge_reconciliation_status_v2', {
    p_event_id: 'event',
  });
});

it.each([
  null,
  {},
  {
    archivePublicationVersion: 'stale-version',
    archiveReadyForActivation: true,
  },
  { archivePublicationVersion: 'version', archiveReadyForActivation: false },
])('blocks an incomplete or unready publication decision (%j)', async (response) => {
  await expect(
    assertArchiveActivationReady(
      vi.fn().mockResolvedValue(response),
      'event',
      'version'
    )
  ).rejects.toThrow('Archive publication is not ready for activation');
});

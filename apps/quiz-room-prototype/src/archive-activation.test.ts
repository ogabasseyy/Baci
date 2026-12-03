import { expect, it, vi } from 'vitest';
import { commitArchiveActivation } from './archive-activation';

it('requires a current authoritative decision for the exact publication', async () => {
  const rpc = vi.fn().mockResolvedValue({
    archivePublicationVersion: 'version',
    archiveReadyForActivation: true,
  });

  await expect(
    commitArchiveActivation(rpc, 'event', 'version')
  ).resolves.toBeUndefined();
  expect(rpc).toHaveBeenCalledWith('activate_quiz_edge_archive_v3', {
    p_event_id: 'event',
    p_publication_version: 'version',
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
    commitArchiveActivation(
      vi.fn().mockResolvedValue(response),
      'event',
      'version'
    )
  ).rejects.toThrow('Archive publication is not ready for activation');
});

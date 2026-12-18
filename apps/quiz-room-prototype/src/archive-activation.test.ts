import { expect, it, vi } from 'vitest';
import { commitArchiveActivation } from './archive-activation';
import { ArchiveWinnerIneligibleError } from './archive-winner-ineligible-error';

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

it('holds only the exact version explicitly blocked by the origin', async () => {
  const held = {
    archiveReadyForActivation: false,
    archiveBlockedReason: 'winner_ineligible',
  };
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({ ...held, archivePublicationVersion: 'current' })
    .mockResolvedValueOnce({ ...held, archivePublicationVersion: 'stale' });
  await expect(
    commitArchiveActivation(rpc, 'event', 'current')
  ).rejects.toBeInstanceOf(ArchiveWinnerIneligibleError);
  await expect(
    commitArchiveActivation(rpc, 'event', 'current')
  ).rejects.toThrow('Archive publication is not ready for activation');
});

it('uses only the timed hold supplied for the exact activation version', async () => {
  await expect(
    commitArchiveActivation(
      vi.fn().mockResolvedValue({
        archivePublicationVersion: 'version',
        archiveReadyForActivation: false,
        archiveBlockedReason: 'winner_ineligible',
        archiveRetryAfterMs: 1_800_000_000_000,
      }),
      'event',
      'version'
    )
  ).rejects.toMatchObject({ retryAfterMs: 1_800_000_000_000 });
});

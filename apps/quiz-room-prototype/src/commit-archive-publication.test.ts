import { expect, it, vi } from 'vitest';
import { commitArchivePublication } from './commit-archive-publication';

const eventId = 'event';
const publicationVersion = 'a'.repeat(64);
const receipt = { eventId, publicationVersion, revision: 2, committed: true };

it.each([
  receipt,
  { ...receipt, revision: 3, committed: false },
])('returns the authoritative event/version decision %j', async (response) => {
  const rpc = vi.fn().mockResolvedValue(response);
  await expect(
    commitArchivePublication(rpc, eventId, publicationVersion, 2)
  ).resolves.toEqual(response);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(
    'commit_quiz_archive_publication_v3',
    {
      p_event_id: eventId,
      p_publication_version: publicationVersion,
      p_applied_revision: 2,
    }
  );
});

it.each([
  { ...receipt, eventId: 'other-event' },
  { ...receipt, publicationVersion: 'b'.repeat(64) },
  { ...receipt, revision: 1 },
  { ...receipt, revision: 3 },
  { ...receipt, committed: false },
])('rejects a receipt outside the applied pin %j', async (response) => {
  await expect(
    commitArchivePublication(
      vi.fn().mockResolvedValue(response),
      eventId,
      publicationVersion,
      2
    )
  ).rejects.toThrow('Invalid archive publication receipt');
});

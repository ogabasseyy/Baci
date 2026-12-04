import { expect, it, vi } from 'vitest';
import { sealArchiveActivationPrivacy } from './seal-archive-activation-privacy';

it.each([
  { sealed: true, revision: 2 },
  { sealed: false, revision: 3 },
])('accepts a consistent acknowledgement %j', async (reply) => {
  const rpc = vi.fn().mockResolvedValue(reply);
  await expect(
    sealArchiveActivationPrivacy(rpc, 'event', 'version', 2)
  ).resolves.toEqual(reply);
  expect(rpc).toHaveBeenCalledWith('seal_quiz_archive_activation_privacy_v3', {
    p_event_id: 'event',
    p_publication_version: 'version',
    p_applied_revision: 2,
  });
});

it.each([
  { sealed: true, revision: 3 },
  { sealed: true, revision: 1 },
  { sealed: false, revision: 2 },
  { sealed: false, revision: -1 },
  { sealed: false, revision: '3' },
  { sealed: 'true', revision: 2 },
])('rejects an inconsistent acknowledgement %j', async (reply) => {
  const rpc = vi.fn().mockResolvedValue(reply);
  await expect(
    sealArchiveActivationPrivacy(rpc, 'event', 'version', 2)
  ).rejects.toThrow('Invalid archive activation privacy seal');
});

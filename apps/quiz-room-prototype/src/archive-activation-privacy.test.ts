import { expect, it, vi } from 'vitest';
import { readArchiveActivationPrivacy } from './archive-activation-privacy';

const id = 'b8400000-0000-4000-8000-000000000001';
const nextCursor = `deletedCustomer:${id}`;
const page = {
  revision: 0,
  blockedAttemptIds: [],
  blockedCustomerIds: [],
  deletedCustomerIds: [id],
  suppressedAttemptIds: [],
  nextCursor,
};

it.each([
  [
    'oversized combined page',
    { ...page, suppressedAttemptIds: Array(500).fill(id) },
    undefined,
  ],
  [
    'malformed customer ID',
    { ...page, deletedCustomerIds: ['bad-id'] },
    undefined,
  ],
  ['missing revision', { ...page, revision: undefined }, undefined],
  ['negative revision', { ...page, revision: -1 }, undefined],
  ['malformed cursor', { ...page, nextCursor: 'bad-cursor' }, undefined],
  ['nonadvancing cursor', page, nextCursor],
])('rejects %s', async (_label, result, after) => {
  const rpc = vi.fn().mockResolvedValue(result);
  await expect(
    readArchiveActivationPrivacy(rpc, 'event', 'version', after)
  ).rejects.toThrow('Invalid archive activation privacy page');
});

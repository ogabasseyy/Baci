import { expect, it } from 'vitest';
import { createEmptyControlState } from './control-state';
import { locatorGroup, rankModerationKey } from './published-rank-projection';

it('keys compact ranks by restrictions, independent of heartbeat or alias changes', async () => {
  const control = {
    ...createEmptyControlState(1000),
    blockedAttemptIds: ['b', 'a'],
    blockedCustomerKeys: ['event:customer', 'other:different'],
    revokedTesterKeys: ['event:user'],
  };
  const expected = await rankModerationKey('event', control);
  expect(
    await rankModerationKey('event', {
      ...control,
      updatedAtMs: 2000,
      sourceConfirmedAtMs: 2000,
      privacyRevision: 9,
      blockedAttemptIds: ['a', 'b', 'a'],
      blockedCustomerKeys: ['event:customer'],
      suppressedAttemptIds: ['suppress'],
      deletedCustomerIds: ['deleted'],
    })
  ).toBe(expected);
  expect(
    await rankModerationKey('event', {
      ...control,
      revokedTesterKeys: ['event:user', 'event:revoked'],
    })
  ).not.toBe(expected);
  expect(locatorGroup('profile-é🙂')).toBe('é🙂');
});

import { expect, it } from 'vitest';
import {
  actorUserId,
  authorizationId,
  getAuthorizationDetails,
  otherId,
} from './authorization.test-support';

const { createClient } = await import('@/lib/supabase/server');
const { readBuilderConsent } = await import('./read-builder-consent');

it('rejects a caller outside the configured pilot owner before querying OAuth', async () => {
  const { auth } = await createClient();
  await expect(
    readBuilderConsent(auth.oauth, authorizationId, otherId)
  ).resolves.toBeNull();
  expect(getAuthorizationDetails).not.toHaveBeenCalled();
  await expect(
    readBuilderConsent(auth.oauth, authorizationId, actorUserId)
  ).resolves.toEqual({ kind: 'pending' });
  expect(getAuthorizationDetails).toHaveBeenCalledOnce();
});

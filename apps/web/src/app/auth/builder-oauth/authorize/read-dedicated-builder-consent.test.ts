import { expect, it } from 'vitest';
import {
  actorUserId,
  authorizationId,
  consentDetails,
  getAuthorizationDetails,
  otherId,
} from './authorization.test-support';

const { createClient } = await import('@/lib/supabase/server');
const { readDedicatedBuilderConsent } = await import(
  './read-dedicated-builder-consent'
);

it('requires the exact dedicated client, owner and callback on pending consent', async () => {
  const { auth } = await createClient();
  await expect(
    readDedicatedBuilderConsent(
      auth.oauth,
      authorizationId,
      actorUserId,
      consentDetails.client.id
    )
  ).resolves.toEqual({ kind: 'pending' });
  getAuthorizationDetails.mockResolvedValueOnce({
    data: { ...consentDetails, user: { id: otherId } },
    error: null,
  });
  await expect(
    readDedicatedBuilderConsent(
      auth.oauth,
      authorizationId,
      actorUserId,
      consentDetails.client.id
    )
  ).resolves.toBeNull();
});

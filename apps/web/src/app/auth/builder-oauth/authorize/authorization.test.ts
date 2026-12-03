import { expect, it, vi } from 'vitest';
import {
  actorUserId,
  authorizationId,
  callback,
  consentDetails,
  getAuthorizationDetails,
  otherId,
} from './authorization.test-support';

const { createClient } = await import('@/lib/supabase/server');
const { readBuilderConsent } = await import('./authorization');

async function readConsent() {
  const { auth } = await createClient();
  return readBuilderConsent(auth.oauth, authorizationId, actorUserId);
}

it('accepts the pending authorization only for the configured client and owner', async () => {
  await expect(readConsent()).resolves.toEqual({ kind: 'pending' });
  expect(getAuthorizationDetails).toHaveBeenCalledWith(authorizationId);
});

it.each([
  { client: { id: otherId }, redirect_url: `${callback}?code=test&state=test` },
  { user: { id: otherId } },
  { redirect_uri: 'https://example.com/callback' },
  { scope: 'openid email' },
])('rejects invalid consent details %j', async (changed) => {
  getAuthorizationDetails.mockResolvedValue({
    data: { ...consentDetails, ...changed },
    error: null,
  });
  await expect(readConsent()).resolves.toBeNull();
});

it.each([
  ['non-pilot owner', otherId],
  ['missing owner binding', undefined],
])('guards before calling Supabase OAuth for %s', async (_label, ownerId) => {
  vi.stubEnv('BACI_BUILDER_UPSTREAM_OAUTH_OWNER_ID', ownerId);
  await expect(readConsent()).resolves.toBeNull();
  expect(getAuthorizationDetails).not.toHaveBeenCalled();
});

it.each([
  'malformed',
  'https://unrelated.example/upstream/callback?code=test&state=test',
  'https://auth.usebaci.com/upstream/callback?code=test&state=test',
  'https://user@builder-auth.usebaci.com/upstream/callback?code=test&state=test',
  `${callback}?code=test&state=test#fragment`,
  `${callback}?code=test&code=another&state=test`,
  `${callback}?code=test&state=test&state=another`,
  `${callback}?code=test&state=`,
  `${callback}?state=test&error=access_denied`,
  `${callback}?code=test&state=test&iss=https%3A%2F%2Fother.example%2Fauth%2Fv1`,
  `${callback}?code=test&state=test&iss=`,
])('rejects an invalid pre-approved callback %s', async (destination) => {
  getAuthorizationDetails.mockResolvedValue({
    data: { redirect_url: destination },
    error: null,
  });
  await expect(readConsent()).resolves.toBeNull();
});

it('allows additive metadata on a redirect-only response to the registered pilot callback', async () => {
  const destination = `${callback}?code=test&state=test`;
  getAuthorizationDetails.mockResolvedValue({
    data: { redirect_url: destination, expires_in: 60 },
    error: null,
  });
  await expect(readConsent()).resolves.toEqual({
    kind: 'approved',
    destination,
  });
});

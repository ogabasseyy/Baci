import { expect, it, vi } from 'vitest';
import {
  actorUserId,
  authorizationId,
  callback,
  consentDetails,
  getAuthorizationDetails,
  otherId,
  upstream,
} from './authorization.test-support';

const { createClient } = await import('@/lib/supabase/server');
const { parseBuilderCallback } = await import('./parse-builder-callback');
const { readBuilderConsent } = await import('./read-builder-consent');

async function readConsent() {
  const { auth } = await createClient();
  return readBuilderConsent(auth.oauth, authorizationId, actorUserId);
}

it('accepts the pending authorization only for the configured client and owner', async () => {
  await expect(readConsent()).resolves.toEqual({ kind: 'pending' });
  expect(getAuthorizationDetails).toHaveBeenCalledWith(authorizationId);
});

it.each([
  { client: { id: otherId } },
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

it('rejects a wrong-client field even on an otherwise valid redirect-only response', async () => {
  getAuthorizationDetails.mockResolvedValue({
    data: {
      redirect_url: `${callback}?code=test&state=test`,
      client: { id: otherId },
    },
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

it.each([
  ['approve', 'code=example&state=fixture'],
  [
    'deny',
    'error=access_denied&error_description=User+denied+the+request&state=fixture',
  ],
] as const)('accepts the GoTrue %s callback without iss and verifies iss if supplied', (decision, query) => {
  const destination = `${callback}?${query}`;
  const expectedIssuer = encodeURIComponent(`${upstream}/auth/v1`);
  const withIssuer = `${destination}&iss=${expectedIssuer}`;

  expect(parseBuilderCallback(destination, decision)).toBe(destination);
  expect(parseBuilderCallback(withIssuer, decision)).toBe(withIssuer);
  expect(
    parseBuilderCallback(`${withIssuer}&iss=${expectedIssuer}`, decision)
  ).toBeNull();
  expect(
    parseBuilderCallback(
      `${destination}&iss=https%3A%2F%2Fexample.com%2Fauth%2Fv1`,
      decision
    )
  ).toBeNull();
});

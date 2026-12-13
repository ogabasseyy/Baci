import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createUpstreamOAuth,
  validateUpstreamEndpoints,
} from './upstream-client.ts';

test('only configured HTTPS upstream endpoints with no query credentials or alternate origin are accepted', () => {
  const issuer = 'https://project.supabase.co/auth/v1';
  assert.doesNotThrow(() =>
    validateUpstreamEndpoints(issuer, {
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      jwks_uri: `${issuer}/.well-known/jwks.json`,
    })
  );
  for (const bad of [
    'http://project.supabase.co/auth/v1/oauth/token',
    'https://attacker.invalid/token',
    'https://user:pass@project.supabase.co/auth/v1/oauth/token',
    'https://project.supabase.co/other',
  ])
    assert.throws(() =>
      validateUpstreamEndpoints(issuer, {
        issuer,
        authorization_endpoint: `${issuer}/oauth/authorize`,
        token_endpoint: bad,
        jwks_uri: `${issuer}/.well-known/jwks.json`,
      })
    );
});

test('rejects a mismatched callback state locally and exchanges only at the configured upstream client', async () => {
  const issuer = 'https://project.supabase.co/auth/v1';
  const redirectUri = 'https://builder-auth.usebaci.com/upstream/callback';
  const tokenEndpoint = `${issuer}/oauth/token`;
  const exchanges: URLSearchParams[] = [];
  const upstream = await createUpstreamOAuth({
    issuer,
    clientId: 'dedicated-builder-client',
    clientSecret: 'dedicated-fixture-secret',
    redirectUri,
    async fetchImpl(input, init) {
      if (String(input) === tokenEndpoint) {
        assert.equal(init?.method, 'POST');
        exchanges.push(new URLSearchParams(String(init?.body)));
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      }
      assert.equal(new URL(String(input)).origin, new URL(issuer).origin);
      return Response.json({
        issuer,
        authorization_endpoint: `${issuer}/oauth/authorize`,
        token_endpoint: tokenEndpoint,
        jwks_uri: `${issuer}/.well-known/jwks.json`,
        token_endpoint_auth_methods_supported: ['client_secret_post'],
      });
    },
  });
  const { transaction } = await upstream.begin();
  const callback = new URL(redirectUri);
  callback.searchParams.set('state', transaction.state);
  callback.searchParams.set('code', 'fixture-code-for-another-client');

  const invalidState = new URL(callback);
  invalidState.searchParams.set('state', 'different-browser-transaction');
  await assert.rejects(
    upstream.complete(invalidState, transaction),
    /Reconnect Baci/
  );
  assert.equal(exchanges.length, 0);

  await assert.rejects(
    upstream.complete(callback, transaction),
    /Reconnect Baci/
  );
  assert.equal(exchanges.length, 1);
  assert.deepEqual(Object.fromEntries(exchanges[0]), {
    client_id: 'dedicated-builder-client',
    client_secret: 'dedicated-fixture-secret',
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
    code: 'fixture-code-for-another-client',
    code_verifier: transaction.verifier,
  });
});

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { exportJWK, generateKeyPair } from 'jose';
import {
  BUILDER_PILOT_ISSUER,
  BUILDER_PILOT_RESOURCE,
} from '../../src/lib/builder-connector/resource.ts';
import { parseProductionAuthConfig } from './production-config.ts';

async function fixture() {
  const key = await generateKeyPair('ES256', { extractable: true });
  return {
    databaseUrl:
      'postgresql://baci_builder_auth_login.fixture:password@pooler.example.test:5432/postgres',
    pilot: {
      actorUserId: '11111111-1111-4111-8111-111111111111',
      merchantId: '22222222-2222-4222-8222-222222222222',
    },
    clientId: 'baci-chatgpt-builder-v1',
    callback: 'https://chatgpt.com/connector_platform_oauth_redirect',
    cookieKeys: [randomBytes(32).toString('base64url')],
    signingKeys: [
      { ...(await exportJWK(key.privateKey)), alg: 'ES256', kid: 'fixture' },
    ],
    vault: {
      activeKeyId: 'v1',
      keys: { v1: randomBytes(32).toString('base64url') },
    },
    upstream: {
      issuer: 'https://project.supabase.co/auth/v1',
      clientId: 'inner-client',
      clientSecret: 'synthetic-client-secret',
    },
    supabase: {
      url: 'https://project.supabase.co',
      anonKey: 'sb_publishable_synthetic',
    },
    connectionTtlSeconds: 86400,
  };
}

test('binds a production broker to the dedicated resource and verified upstream', async () => {
  const config = parseProductionAuthConfig(await fixture());
  assert.equal(config.provider.issuer, 'https://builder-auth.usebaci.com');
  assert.equal(
    config.provider.resource,
    'https://builder-mcp.usebaci.com/builder/mcp'
  );
  assert.equal(config.provider.issuer, BUILDER_PILOT_ISSUER);
  assert.equal(config.provider.resource, BUILDER_PILOT_RESOURCE);
  assert.equal(
    config.upstream.redirectUri,
    'https://builder-auth.usebaci.com/upstream/callback'
  );
  assert.equal(config.vault.keys.get('v1')?.byteLength, 32);
});

test('rejects broad database roles, insecure transport and mismatched upstreams', async () => {
  const config = await fixture();
  for (const bad of [
    {
      ...config,
      databaseUrl:
        'postgresql://postgres:password@pooler.example.test/postgres',
    },
    { ...config, databaseUrl: `${config.databaseUrl}?sslmode=disable` },
    {
      ...config,
      databaseUrl:
        'postgresql://baci_builder_auth_login.fixture:password@pooler.example.test:6543/postgres',
    },
    { ...config, callback: 'http://chatgpt.com/callback' },
    { ...config, pilot: undefined },
    { ...config, pilot: { ...config.pilot, merchantId: 'any-store' } },
    { ...config, clientId: 'commerce-client' },
    {
      ...config,
      callback:
        'https://chatgpt.com/connector_platform_oauth_redirect?token=example',
    },
    {
      ...config,
      supabase: { ...config.supabase, url: 'https://other.supabase.co' },
    },
  ])
    assert.throws(() => parseProductionAuthConfig(bad), /INVALID_AUTH_CONFIG/);
});

test('rejects missing or reused vault keys and unknown configuration', async () => {
  const config = await fixture();
  for (const bad of [
    { ...config, vault: { activeKeyId: 'missing', keys: config.vault.keys } },
    {
      ...config,
      vault: { activeKeyId: 'v1', keys: { v1: config.cookieKeys[0] } },
    },
    {
      ...config,
      upstream: { ...config.upstream, clientSecret: config.cookieKeys[0] },
    },
    {
      ...config,
      supabase: { ...config.supabase, anonKey: 'sb_secret_not-public' },
    },
    { ...config, extra: 'unexpected' },
  ])
    assert.throws(() => parseProductionAuthConfig(bad), /INVALID_AUTH_CONFIG/);
});

test('accepts only the dedicated login principal instead of the NOLOGIN storage role', async () => {
  const config = await fixture();
  assert.doesNotThrow(() =>
    parseProductionAuthConfig({
      ...config,
      databaseUrl:
        'postgresql://baci_builder_auth_login.fixture:password@pooler.example.test:5432/postgres',
    })
  );
  assert.throws(
    () =>
      parseProductionAuthConfig({
        ...config,
        databaseUrl:
          'postgresql://baci_builder_auth_storage.fixture:password@pooler.example.test:5432/postgres',
      }),
    /INVALID_AUTH_CONFIG/
  );
});

test('accepts only pilot connection lifetimes that can cover qualification', async () => {
  const input = await fixture();
  assert.equal(
    parseProductionAuthConfig({ ...input, connectionTtlSeconds: 3600 })
      .connectionTtlSeconds,
    3600
  );
  assert.equal(
    parseProductionAuthConfig({ ...input, connectionTtlSeconds: 2592000 })
      .connectionTtlSeconds,
    2592000
  );
  for (const connectionTtlSeconds of [300, 3300, 3599, 2592001, 2678400]) {
    assert.throws(
      () => parseProductionAuthConfig({ ...input, connectionTtlSeconds }),
      /INVALID_AUTH_CONFIG/
    );
  }
});

test('accepts a dedicated enrollment key and rejects reuse of a vault key', async () => {
  const config = await fixture();
  const onboarding = {
    enrollmentId: '33333333-3333-4333-8333-333333333333',
    notBefore: Date.now() - 60_000,
    email: 'pilot@example.test',
    businessName: 'Pilot Studio',
    requestedSlug: 'pilot-studio',
    key: randomBytes(32).toString('base64url'),
  };
  assert.deepEqual(
    parseProductionAuthConfig({ ...config, onboarding }).onboarding,
    onboarding
  );
  assert.throws(
    () =>
      parseProductionAuthConfig({
        ...config,
        onboarding: { ...onboarding, notBefore: Date.now() + 600_000 },
      }),
    /INVALID_AUTH_CONFIG/
  );
  assert.throws(
    () =>
      parseProductionAuthConfig({
        ...config,
        onboarding: { ...onboarding, key: config.vault.keys.v1 },
      }),
    /INVALID_AUTH_CONFIG/
  );
});

test('local Codex client requires explicit boolean opt-in', async () => {
  const input = await fixture();
  assert.equal(
    parseProductionAuthConfig(input).provider.enableLocalCodex,
    undefined
  );
  assert.equal(
    parseProductionAuthConfig({ ...input, enableLocalCodex: true }).provider
      .enableLocalCodex,
    true
  );
  assert.throws(() =>
    parseProductionAuthConfig({ ...input, enableLocalCodex: 'true' })
  );
});

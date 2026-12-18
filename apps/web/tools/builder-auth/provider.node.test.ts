import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, get } from 'node:http';
import { test } from 'node:test';
import { exportJWK, generateKeyPair } from 'jose';
import {
  BUILDER_PILOT_ISSUER,
  BUILDER_PILOT_RESOURCE,
} from '../../src/lib/builder-connector/resource.ts';
import { createBuilderProvider } from './provider.ts';
import { createBuilderAuthHandler } from './server.ts';

test('provider refuses missing callback, HTTP hosts and reused signing/cookie configuration', async () => {
  const keys = await generateKeyPair('ES256', { extractable: true });
  const jwk = {
    ...(await exportJWK(keys.privateKey)),
    alg: 'ES256',
    kid: 'fixture',
  };
  for (const invalid of [
    { callback: 'http://chatgpt.com/callback' },
    { issuer: 'http://auth.usebaci.com' },
    { cookieKeys: [] },
    { jwks: { keys: [] } },
  ]) {
    assert.throws(() =>
      createBuilderProvider(
        {
          issuer: 'https://auth.usebaci.com',
          resource: 'https://mcp.usebaci.com/builder/mcp',
          callback: 'https://chatgpt.com/approved-callback',
          clientId: 'new-builder-client',
          cookieKeys: ['fixture-cookie-key-with-more-than-32-bytes'],
          jwks: { keys: [jwk] },
          ...invalid,
        },
        {} as never
      )
    );
  }
});

test('dedicated pilot discovery works through the loopback TLS ingress', async () => {
  const keys = await generateKeyPair('ES256', { extractable: true });
  const provider = createBuilderProvider(
    {
      issuer: BUILDER_PILOT_ISSUER,
      resource: BUILDER_PILOT_RESOURCE,
      callback: 'https://chatgpt.com/connector_platform_oauth_redirect',
      clientId: 'builder-pilot-client',
      cookieKeys: ['fixture-cookie-key-with-more-than-32-bytes'],
      jwks: {
        keys: [
          {
            ...(await exportJWK(keys.privateKey)),
            alg: 'ES256',
            kid: 'fixture',
          },
        ],
      },
    },
    {} as never,
    { actorUserId: 'test-owner', merchantId: 'test-store' }
  );
  const handler = createBuilderAuthHandler({
    provider,
    storage: {} as never,
    upstream: {} as never,
    issuer: BUILDER_PILOT_ISSUER,
    resource: BUILDER_PILOT_RESOURCE,
    supabase: { url: 'https://fixture.supabase.co', anonKey: 'public-fixture' },
    connectionTtlSeconds: 600,
    pilot: { actorUserId: 'test-owner', merchantId: 'test-store' },
    authenticateDisconnect: async () => 'test-owner',
  });
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert(address && typeof address === 'object');
    const target = new URL(
      '/.well-known/oauth-authorization-server',
      `http://127.0.0.1:${address.port}`
    );
    const metadata = await new Promise<Record<string, unknown>>(
      (resolve, reject) => {
        get(
          target,
          { headers: { host: new URL(BUILDER_PILOT_ISSUER).host } },
          async (response) => {
            try {
              assert.equal(response.statusCode, 200);
              const chunks: Buffer[] = [];
              for await (const chunk of response)
                chunks.push(Buffer.from(chunk));
              resolve(JSON.parse(Buffer.concat(chunks).toString()));
            } catch (error) {
              reject(error);
            }
          }
        ).on('error', reject);
      }
    );
    assert.equal(metadata.issuer, BUILDER_PILOT_ISSUER);
    assert.equal(
      metadata.authorization_endpoint,
      `${BUILDER_PILOT_ISSUER}/auth`
    );
    assert.equal(metadata.token_endpoint, `${BUILDER_PILOT_ISSUER}/token`);
    assert.deepEqual(metadata.token_endpoint_auth_methods_supported, ['none']);
    assert.deepEqual(metadata.code_challenge_methods_supported, ['S256']);
    assert(Array.isArray(metadata.scopes_supported));
    assert(metadata.scopes_supported.includes('storefront.read'));
    assert(metadata.scopes_supported.includes('storefront.write'));
    assert(!metadata.scopes_supported.includes('storefront.publish'));
  } finally {
    server.close();
    await once(server, 'close');
  }
});

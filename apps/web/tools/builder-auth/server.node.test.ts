import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { exportJWK, generateKeyPair, jwtVerify } from 'jose';
import {
  BUILDER_PILOT_ISSUER,
  BUILDER_PILOT_RESOURCE,
} from '../../src/lib/builder-connector/resource.ts';
import { createBuilderProvider } from './provider.ts';
import { createBuilderAuthHandler } from './server.ts';
import { createTestBrowser, requireString } from './test-browser.ts';
import { databaseFixture } from './test-fixtures.ts';

const actor = '10000000-0000-4000-8000-000000000001';
const pilotTarget = {
  actorUserId: actor,
  merchantId: '30000000-0000-4000-8000-000000000002',
};

test(
  'real broker redirects, path-scoped cookies, consent, token isolation and review-safe revocation',
  {
    timeout: 90000,
  },
  () => exerciseBroker(false)
);

test(
  'dedicated pilot advertises issuer identification and binds PKCE, consent and refresh to one existing store',
  {
    timeout: 90000,
  },
  () => exerciseBroker(true)
);

async function exerciseBroker(isPilot: boolean) {
  const pilot = isPilot ? pilotTarget : undefined;
  const resource = pilot
    ? BUILDER_PILOT_RESOURCE
    : 'https://mcp.usebaci.com/builder/mcp';
  const callback = pilot
    ? 'https://chatgpt.com/connector_platform_oauth_redirect'
    : 'https://chatgpt.com/new-builder-callback';
  const clientId = pilot ? 'baci-chatgpt-builder-v1' : 'new-builder-client';
  const db = await databaseFixture();
  const dir = mkdtempSync(join(tmpdir(), 'baci-builder-auth-'));
  let server: ReturnType<typeof createServer> | undefined;
  try {
    await db.pool.query('INSERT INTO auth.users VALUES($1)', [actor]);
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:P-256',
        '-nodes',
        '-keyout',
        join(dir, 'key.pem'),
        '-out',
        join(dir, 'cert.pem'),
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
      ],
      { stdio: 'ignore' }
    );
    let handle: ReturnType<typeof createBuilderAuthHandler>;
    server = createServer(
      {
        key: readFileSync(join(dir, 'key.pem')),
        cert: readFileSync(join(dir, 'cert.pem')),
      },
      (req, res) => {
        void handle(req, res);
      }
    );
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    const address = server.address();
    assert(address && typeof address === 'object');
    const transportOrigin = `https://127.0.0.1:${address.port}`;
    const issuer = pilot ? BUILDER_PILOT_ISSUER : transportOrigin;
    const key = await generateKeyPair('ES256', { extractable: true });
    const provider = await createBuilderProvider(
      {
        issuer,
        resource,
        callback,
        clientId,
        cookieKeys: [randomBytes(32).toString('base64url')],
        jwks: {
          keys: [
            {
              ...(await exportJWK(key.privateKey)),
              alg: 'ES256',
              kid: 'local',
            },
          ],
        },
      },
      db.storage,
      pilot
    );
    const prompts: string[] = [];
    provider.on('interaction.started', (_ctx, interaction) => {
      prompts.push(interaction.name);
    });
    let expectedState = '';
    const upstream = {
      begin: async () => {
        expectedState = randomBytes(32).toString('hex');
        return {
          url: new URL(`https://upstream.invalid/auth?state=${expectedState}`),
          transaction: {
            state: expectedState,
            nonce: 'fixture-nonce',
            verifier: 'fixture-verifier',
            redirectUri: `${issuer}/upstream/callback`,
            createdAt: Date.now(),
          },
        };
      },
      complete: async (url: URL, tx: unknown) => {
        assert.equal(
          url.searchParams.get('state'),
          (tx as { state: string }).state
        );
        return {
          subject: actor,
          tokens: {
            accessToken: 'dedicated-upstream-access',
            refreshToken: 'dedicated-upstream-refresh',
            expiresAt: Date.now() + 300000,
          },
        };
      },
      refresh: async () => ({
        accessToken: 'refreshed',
        refreshToken: 'rotated',
        expiresAt: Date.now() + 300000,
      }),
    };
    let ownedTarget: string | null = pilot?.merchantId ?? null;
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      return Response.json(
        url.includes('/auth/v1/user')
          ? { id: actor, aud: 'authenticated', role: 'authenticated' }
          : ownedTarget
            ? [{ id: ownedTarget }]
            : []
      );
    };
    handle = createBuilderAuthHandler({
      provider,
      storage: db.storage,
      upstream,
      issuer,
      resource,
      supabase: {
        url: 'https://fixture.supabase.co',
        anonKey: 'fixture-public',
        fetchImpl: fakeFetch,
      },
      connectionTtlSeconds: 3600,
      pilot,
      authenticateDisconnect: async () => {
        throw new Error('No authenticated browser');
      },
    });
    const { jar, send } = createTestBrowser(issuer, transportOrigin);
    if (pilot) {
      const discovery = await send('/.well-known/oauth-authorization-server');
      assert.equal(discovery.status, 200);
      const metadata = JSON.parse(discovery.text);
      assert.equal(metadata.issuer, BUILDER_PILOT_ISSUER);
      assert.equal(
        metadata.authorization_response_iss_parameter_supported,
        true
      );
      assert.equal(metadata.authorization_endpoint, `${issuer}/auth`);
      assert.equal(metadata.token_endpoint, `${issuer}/token`);
      assert.deepEqual(metadata.token_endpoint_auth_methods_supported, [
        'none',
      ]);
      assert.deepEqual(metadata.code_challenge_methods_supported, ['S256']);
      assert.equal(metadata.registration_endpoint, undefined);
      assert(!metadata.scopes_supported.includes('storefront.publish'));
    }
    const verifier = randomBytes(32).toString('base64url');
    const authPath = `/auth?${new URLSearchParams({ client_id: clientId, redirect_uri: callback, response_type: 'code', scope: 'openid offline_access storefront.read storefront.write', state: 'outer-state', nonce: 'outer-nonce', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource, prompt: 'consent' })}`;
    async function authorize(failure?: 'changed-target' | 'create' | 'deny') {
      const start = await send(authPath);
      assert.equal(start.status, 303);
      const interaction = requireString(start.location);
      const login = await send(interaction);
      assert.equal(
        new URL(requireString(login.location)).origin,
        'https://upstream.invalid'
      );
      assert(
        [...jar.values()].some((c) => c.path.startsWith('/interaction/')),
        'real provider cookie is path-scoped'
      );
      const innerReturn = await send(
        `/upstream/callback?code=synthetic&state=${expectedState}`
      );
      assert.equal(innerReturn.status, 303);
      assert.equal(innerReturn.referrerPolicy, 'no-referrer');
      const consent = await send(requireString(innerReturn.location));
      assert.equal(consent.status, 200);
      assert.equal(consent.referrerPolicy, 'strict-origin');
      assert(!consent.text.includes('dedicated-upstream'));
      assert(!consent.text.includes('refreshToken'));
      if (pilot) {
        assert(consent.text.includes(pilot.merchantId));
        assert(!consent.text.includes('name="create"'));
      }
      const csrf = /name="csrf" value="([^"]+)"/.exec(consent.text)?.[1];
      assert(csrf);
      if (failure === 'changed-target')
        ownedTarget = '30000000-0000-4000-8000-000000000001';
      const approved = await send(requireString(innerReturn.location), {
        csrf,
        decision: failure === 'deny' ? 'deny' : 'approve',
        ...(!pilot || failure === 'create' ? { create: 'yes' } : {}),
      });
      if (failure === 'changed-target' || failure === 'create') {
        assert.equal(approved.status, 400);
        ownedTarget = pilot?.merchantId ?? null;
        return null;
      }
      assert.equal(approved.status, 303);
      let result = approved;
      for (let i = 0; i < 6 && !result.location?.startsWith(callback); i++) {
        assert.equal(
          new URL(requireString(result.location), issuer).origin,
          issuer,
          `Unexpected next redirect after approval, step ${i}, prompts ${prompts.join(',')}`
        );
        result = await send(requireString(result.location));
      }
      assert(result.location?.startsWith(callback));
      const redirect = new URL(requireString(result.location));
      assert.equal(redirect.origin + redirect.pathname, callback);
      assert.equal(redirect.searchParams.get('state'), 'outer-state');
      if (pilot) assert.equal(redirect.searchParams.get('iss'), issuer);
      if (failure === 'deny') {
        assert.equal(redirect.searchParams.get('error'), 'access_denied');
        assert.equal(redirect.searchParams.has('code'), false);
        return null;
      }
      const code = redirect.searchParams.get('code');
      assert(code);
      const exchange = await send('/token', {
        client_id: clientId,
        grant_type: 'authorization_code',
        redirect_uri: callback,
        code,
        code_verifier: verifier,
        resource,
      });
      assert.equal(exchange.status, 200);
      const tokens = JSON.parse(exchange.text);
      assert(tokens.refresh_token);
      assert(!exchange.text.includes('dedicated-upstream'));
      assert(
        !JSON.stringify(
          (
            await db.pool.query(
              'SELECT id,uid,user_code,payload FROM builder_authorization.provider_records'
            )
          ).rows
        ).includes(tokens.refresh_token)
      );
      return tokens as { access_token: string; refresh_token: string };
    }
    if (pilot) {
      assert.equal(await authorize('create'), null);
      assert.equal(await authorize('deny'), null);
    }
    const tokens = await authorize();
    assert(tokens);
    const verified = await jwtVerify(tokens.access_token, key.publicKey, {
      issuer,
      audience: resource,
      algorithms: ['ES256'],
      typ: 'at+jwt',
    });
    const id = String(verified.payload.connectionId);
    assert.equal(verified.payload.sub, actor);
    assert.equal(verified.payload.grantVersion, 1);
    const connection = await db.storage.readConnection(id);
    assert.equal(connection?.allowCreateStore, !pilot);
    assert.deepEqual(
      connection?.allowedMerchantIds,
      pilot ? [pilot.merchantId] : []
    );
    if (pilot) {
      assert.deepEqual(verified.payload.scope?.toString().split(' ').sort(), [
        'storefront.read',
        'storefront.write',
      ]);
    }
    const refreshed = await send('/token', {
      client_id: clientId,
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
      resource,
    });
    assert.equal(refreshed.status, 200);
    const next = JSON.parse(refreshed.text) as {
      access_token: string;
      refresh_token: string;
    };
    if (pilot) {
      const renewed = await jwtVerify(next.access_token, key.publicKey, {
        issuer,
        audience: resource,
      });
      assert.equal(renewed.payload.connectionId, id);
      assert.equal(renewed.payload.sub, actor);
    }
    assert.notEqual(next.refresh_token, tokens.refresh_token);
    const second = await authorize();
    assert(second);
    const secondClaims = await jwtVerify(second.access_token, key.publicKey, {
      issuer,
      audience: resource,
    });
    const secondId = String(secondClaims.payload.connectionId);
    assert.notEqual(secondId, id);
    const reused = await send('/token', {
      client_id: clientId,
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
      resource,
    });
    assert.notEqual(reused.status, 200);
    assert.equal((await db.storage.readConnection(id))?.status, 'revoked');
    assert.equal((await db.storage.readConnection(secondId))?.status, 'active');
    const noResource = await send('/token', {
      client_id: clientId,
      grant_type: 'refresh_token',
      refresh_token: second.refresh_token,
    });
    assert.notEqual(noResource.status, 200);
    await db.storage.revoke(secondId);
    assert.equal(
      (await db.storage.readConnection(secondId))?.status,
      'revoked'
    );
    assert.equal(await authorize('changed-target'), null);
    // An invalid callback clears the host-only cookie; a fresh request can restart.
    const bad = await send('/upstream/callback?state=invalid');
    assert.equal(bad.status, 400);
    assert(!jar.has('__Host-baci-builder-link'));
    const start = await send(authPath);
    const login = await send(requireString(start.location));
    assert.equal(
      new URL(requireString(login.location)).origin,
      'https://upstream.invalid'
    );
  } finally {
    if (server) await new Promise<void>((r) => server?.close(() => r()));
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

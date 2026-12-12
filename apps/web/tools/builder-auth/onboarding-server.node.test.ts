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
  BUILDER_PILOT_ISSUER as issuer,
  BUILDER_PILOT_RESOURCE as resource,
} from '../../src/lib/builder-connector/resource.ts';
import { createBuilderProvider } from './provider.ts';
import { createBuilderAuthHandler } from './server.ts';
import { createTestBrowser, requireString } from './test-browser.ts';
import { databaseFixture } from './test-fixtures.ts';

const clientId = 'fixture-chatgpt-client';
const callback = 'https://chatgpt.com/connector_platform_oauth_redirect';
const enrolled = {
  actorUserId: '10000000-0000-4000-8000-000000000003',
  merchantId: '30000000-0000-4000-8000-000000000004',
};
const pilot = {
  actorUserId: '10000000-0000-4000-8000-000000000001',
  merchantId: '30000000-0000-4000-8000-000000000002',
};

test('real OIDC server completes enrollment, decline, reconnect and bound code exchange', {
  timeout: 90000,
}, async () => {
  const db = await databaseFixture();
  const directory = mkdtempSync(join(tmpdir(), 'baci-onboarding-broker-'));
  let server: ReturnType<typeof createServer> | undefined;
  try {
    const cert = join(directory, 'certificate.pem');
    const key = join(directory, 'private.pem');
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
        key,
        '-out',
        cert,
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
      ],
      { stdio: 'ignore' }
    );
    const signing = await generateKeyPair('ES256', { extractable: true });
    let established = false;
    const provider = createBuilderProvider(
      {
        issuer,
        resource,
        callback,
        clientId,
        cookieKeys: [randomBytes(32).toString('base64url')],
        jwks: {
          keys: [
            {
              ...(await exportJWK(signing.privateKey)),
              alg: 'ES256',
              kid: 'fixture',
            },
          ],
        },
      },
      db.storage,
      pilot,
      async () => (established ? enrolled : null)
    );
    await db.pool.query('INSERT INTO auth.users VALUES($1)', [
      enrolled.actorUserId,
    ]);
    let upstreamState = '';
    const upstream = {
      async begin() {
        upstreamState = randomBytes(32).toString('base64url');
        return {
          url: new URL(
            `https://upstream.invalid/oauth/authorize?state=${upstreamState}`
          ),
          transaction: {
            state: upstreamState,
            nonce: 'fixture-nonce',
            verifier: 'fixture-verifier',
            redirectUri: `${issuer}/upstream/callback`,
            createdAt: Date.now(),
          },
        };
      },
      async complete(url: URL, tx: unknown) {
        assert.equal(
          url.searchParams.get('state'),
          (tx as { state: string }).state
        );
        return {
          subject: enrolled.actorUserId,
          tokens: {
            accessToken: 'fixture-upstream-access',
            refreshToken: 'fixture-upstream-refresh',
            expiresAt: Date.now() + 300000,
          },
        };
      },
      async refresh() {
        throw new Error('Unexpected upstream refresh');
      },
    };
    const handler = createBuilderAuthHandler({
      provider,
      storage: db.storage,
      upstream,
      issuer,
      resource,
      pilot,
      supabase: {
        url: 'https://fixture.supabase.co',
        anonKey: 'fixture-public',
        fetchImpl: async (input) => {
          const url = new URL(String(input));
          if (url.pathname === '/auth/v1/user')
            return Response.json({ id: enrolled.actorUserId });
          assert.equal(url.pathname, '/rest/v1/merchants');
          assert.equal(
            url.searchParams.get('user_id'),
            `eq.${enrolled.actorUserId}`
          );
          assert.equal(url.searchParams.get('id'), `eq.${enrolled.merchantId}`);
          return Response.json(
            established ? [{ id: enrolled.merchantId }] : []
          );
        },
      },
      connectionTtlSeconds: 600,
      authenticateDisconnect: async () => {
        throw new Error('Unexpected disconnect');
      },
      createOnboardingStart: () =>
        new URL('https://usebaci.com/auth/builder-oauth/start?intent=fixture'),
      async verifyApprovedOnboarding(input) {
        assert.deepEqual(input, {
          subject: enrolled.actorUserId,
          accessToken: 'fixture-upstream-access',
          clientId,
          state: upstreamState,
        });
        established = true;
        return enrolled.merchantId;
      },
    });
    server = createServer(
      { cert: readFileSync(cert), key: readFileSync(key) },
      (req, res) => {
        void handler(req, res);
      }
    );
    await new Promise<void>((resolve) =>
      server?.listen(0, '127.0.0.1', resolve)
    );
    const address = server.address();
    assert(address && typeof address === 'object');
    const { jar, send } = createTestBrowser(
      issuer,
      `https://127.0.0.1:${address.port}`
    );
    const verifier = randomBytes(32).toString('base64url');
    const authPath = (scope: string) =>
      `/auth?${new URLSearchParams({
        client_id: clientId,
        redirect_uri: callback,
        response_type: 'code',
        scope,
        state: 'outer-state',
        ...(scope.includes('openid') ? { nonce: 'outer-nonce' } : {}),
        code_challenge: createHash('sha256')
          .update(verifier)
          .digest('base64url'),
        code_challenge_method: 'S256',
        resource,
        ...(scope.includes('openid') ? { prompt: 'consent' } : {}),
      })}`;
    const oidcScope = 'openid offline_access storefront.read storefront.write';
    const resourceOnlyScope = 'storefront.read storefront.write';
    async function begin(scope = oidcScope) {
      const initial = await send(authPath(scope));
      assert.equal(initial.status, 303);
      const start = await send(requireString(initial.location));
      assert.equal(
        start.location,
        'https://usebaci.com/auth/builder-oauth/start?intent=fixture'
      );
      assert(
        [...jar.values()].some((cookie) =>
          cookie.path.startsWith('/interaction/')
        )
      );
    }
    async function finish(redirect: string) {
      let location = redirect;
      for (
        let attempt = 0;
        attempt < 6 && !location.startsWith(callback);
        attempt++
      ) {
        const response = await send(location);
        assert.equal(response.status, 303);
        location = requireString(response.location);
      }
      assert(location.startsWith(callback));
      return new URL(location);
    }
    await begin();
    const decline = await send(`/onboarding/cancel?state=${upstreamState}`);
    assert.equal(decline.status, 303);
    const declined = await finish(requireString(decline.location));
    assert.equal(declined.searchParams.get('error'), 'access_denied');
    assert.equal(declined.searchParams.has('code'), false);
    assert.equal(established, false);

    let previousConnectionId: string | undefined;
    let previousState = upstreamState;
    for (const reconnect of [false, true]) {
      await begin(reconnect ? resourceOnlyScope : oidcScope);
      assert.notEqual(upstreamState, previousState);
      previousState = upstreamState;
      assert.equal(established, reconnect);
      const upstreamResult = await send(
        `/upstream/callback?code=fixture&state=${upstreamState}`
      );
      assert.equal(upstreamResult.status, 303);
      assert.equal(established, previousConnectionId !== undefined);
      const authorized = await finish(requireString(upstreamResult.location));
      assert.equal(authorized.searchParams.get('state'), 'outer-state');
      assert.equal(authorized.searchParams.get('iss'), issuer);
      const tokenResult = await send('/token', {
        client_id: clientId,
        grant_type: 'authorization_code',
        redirect_uri: callback,
        code: requireString(authorized.searchParams.get('code')),
        code_verifier: verifier,
        resource,
      });
      assert.equal(tokenResult.status, 200);
      const tokens = JSON.parse(tokenResult.text) as {
        access_token: string;
        refresh_token: string;
      };
      assert(
        tokens.refresh_token,
        'ChatGPT needs renewal after the five-minute access window'
      );
      assert(!tokenResult.text.includes('fixture-upstream'));
      const { payload } = await jwtVerify(
        tokens.access_token,
        signing.publicKey,
        { issuer, audience: resource }
      );
      assert.equal(payload.sub, enrolled.actorUserId);
      const connection = await db.storage.readConnection(
        String(payload.connectionId)
      );
      assert.deepEqual(connection?.allowedMerchantIds, [enrolled.merchantId]);
      assert.equal(connection?.allowCreateStore, false);
      assert.equal(connection?.status, 'active');
      assert.equal(connection?.revokedAt, null);
      assert.notEqual(connection?.connectionId, previousConnectionId);
      previousConnectionId = connection?.connectionId;
      if (reconnect) {
        const refresh = (token: string, target?: string) =>
          send('/token', {
            client_id: clientId,
            grant_type: 'refresh_token',
            refresh_token: token,
            ...(target ? { resource: target } : {}),
          });
        const result = await refresh(tokens.refresh_token);
        assert.equal(result.status, 200);
        const renewed = JSON.parse(result.text) as typeof tokens;
        assert(renewed.refresh_token);
        assert.notEqual(renewed.refresh_token, tokens.refresh_token);
        const verified = await jwtVerify(
          renewed.access_token,
          signing.publicKey,
          {
            issuer,
            audience: resource,
          }
        );
        assert.equal(verified.payload.sub, enrolled.actorUserId);
        assert.equal(verified.payload.connectionId, previousConnectionId);
        assert.equal(verified.payload.scope, resourceOnlyScope);
        assert(previousConnectionId);
        const explicit = await refresh(renewed.refresh_token, resource);
        assert.equal(explicit.status, 200);
        const rotated = JSON.parse(explicit.text) as typeof tokens;
        assert(rotated.refresh_token);
        await db.storage.revoke(previousConnectionId);
        assert.equal((await refresh(rotated.refresh_token)).status, 400);
      }
    }
  } finally {
    if (server)
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    await db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

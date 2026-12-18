import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { jwtVerify } from 'jose';
import { BUILDER_PILOT_ISSUER } from '../../src/lib/builder-connector/resource.ts';
import { checkRedirectIsolation } from './check-redirect-isolation.test-support.ts';
import { withBrokerFixture } from './server-fixture.test-support.ts';
import { createTestBrowser, requireString } from './test-browser.ts';

export async function exerciseBroker(
  isPilot: boolean,
  localClient = false,
  partnerCallback?: string,
  partner = { id: 'baci-muse-builder-v1', name: 'Muse' }
) {
  await withBrokerFixture(
    isPilot,
    async ({
      seedOtherOwner,
      actor,
      pilot,
      issuer,
      resource,
      clientId: primaryId,
      callback: primaryCallback,
      transportOrigin,
      publicKey,
      db,
      prompts,
      upstreamState,
      changeOwnedTarget,
    }) => {
      const primary = localClient ? 'baci-codex-local-v1' : primaryId;
      const clientId = partnerCallback ? partner.id : primary;
      const callback =
        partnerCallback ??
        (localClient ? 'http://127.0.0.1:31589/callback' : primaryCallback);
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
      const authPath = `/auth?${new URLSearchParams({ client_id: clientId, redirect_uri: callback, response_type: 'code', scope: localClient || partnerCallback ? 'storefront.read storefront.write' : 'openid offline_access storefront.read storefront.write', state: 'outer-state', ...(partnerCallback ? { prompt: 'login', login_hint: 'qa@example.com' } : localClient ? {} : { nonce: 'outer-nonce', prompt: 'consent' }), code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource })}`;
      if (isPilot)
        await checkRedirectIsolation(
          send,
          new URL(authPath, issuer),
          primaryId,
          primaryCallback,
          localClient,
          partnerCallback
        );
      async function authorize(
        failure?: 'changed-target' | 'create' | 'deny' | 'upstream-state'
      ) {
        const start = await send(authPath);
        assert.equal(start.status, 303);
        const interaction = requireString(start.location);
        assert.equal(
          new URL(interaction, issuer).searchParams.get('error_description'),
          null
        );
        const login = await send(interaction);
        assert.equal(
          new URL(requireString(login.location)).origin,
          'https://upstream.invalid'
        );
        assert(
          [...jar.values()].some((c) => c.path.startsWith('/interaction/')),
          'real provider cookie is path-scoped'
        );
        const currentState = upstreamState();
        const callbackPath = `/upstream/callback?code=synthetic&state=${currentState}`;
        if (failure === 'upstream-state') {
          const wrong = await send(
            '/upstream/callback?code=synthetic&state=wrong'
          );
          assert.equal(wrong.status, 400);
          assert.equal(wrong.location, undefined);
          const replay = await send(callbackPath);
          assert.equal(replay.status, 400);
          assert.equal(replay.location, undefined);
          return null;
        }
        const innerReturn = await send(callbackPath);
        assert.equal(innerReturn.status, 303);
        assert.equal(innerReturn.referrerPolicy, 'no-referrer');
        assert.match(
          innerReturn.contentSecurityPolicy ?? '',
          /form-action 'self';/
        );
        const consent = await send(requireString(innerReturn.location));
        assert.equal(consent.status, 200);
        assert.equal(consent.referrerPolicy, 'strict-origin');
        if (partnerCallback) {
          assert.ok(consent.text.includes(`Connect Baci to ${partner.name}`));
          assert.ok(
            consent.contentSecurityPolicy?.includes(
              `form-action 'self' ${new URL(callback).origin};`
            )
          );
        } else
          assert.match(
            consent.contentSecurityPolicy ?? '',
            localClient
              ? /form-action 'self' http:\/\/127\.0\.0\.1:31589\/callback;/
              : isPilot
                ? /form-action 'self' https:\/\/chatgpt\.com https:\/\/platform\.openai\.com\/apps-manage\/oauth;/
                : /form-action 'self' https:\/\/chatgpt\.com;/
          );
        if (localClient)
          assert.match(consent.text, /Connect Baci to local Codex/);
        assert(!consent.text.includes('dedicated-upstream'));
        assert(!consent.text.includes('refreshToken'));
        if (pilot) {
          assert(!consent.text.includes(pilot.merchantId));
          assert(consent.text.includes('Orbit Studio'));
          assert(!consent.text.includes('name="create"'));
        }
        const csrf = /name="csrf" value="([^"]+)"/.exec(consent.text)?.[1];
        assert(csrf);
        if (failure === 'changed-target')
          changeOwnedTarget('30000000-0000-4000-8000-000000000001');
        const approved = await send(requireString(innerReturn.location), {
          csrf,
          decision: failure === 'deny' ? 'deny' : 'approve',
          ...(!pilot || failure === 'create' ? { create: 'yes' } : {}),
        });
        if (failure === 'changed-target' || failure === 'create') {
          assert.equal(approved.status, 400);
          changeOwnedTarget(pilot?.merchantId ?? null);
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
        assert.equal(await authorize('upstream-state'), null);
      }
      const verifyOwner = partnerCallback
        ? await seedOtherOwner(jar)
        : undefined;
      const tokens = await authorize();
      await verifyOwner?.();
      assert(tokens);
      const verified = await jwtVerify(tokens.access_token, publicKey, {
        issuer,
        audience: resource,
        algorithms: ['ES256'],
        typ: 'at+jwt',
      });
      const id = String(verified.payload.connectionId);
      const lifetime = clientId === 'baci-muse-builder-v1' ? 3600 : 300;
      assert.equal(
        Number(verified.payload.exp) - Number(verified.payload.iat),
        lifetime
      );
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
        const renewed = await jwtVerify(next.access_token, publicKey, {
          issuer,
          audience: resource,
        });
        assert.equal(
          Number(renewed.payload.exp) - Number(renewed.payload.iat),
          lifetime
        );
        assert.equal(renewed.payload.connectionId, id);
        assert.equal(renewed.payload.sub, actor);
      }
      assert.notEqual(next.refresh_token, tokens.refresh_token);
      const second = await authorize();
      assert(second);
      const secondClaims = await jwtVerify(second.access_token, publicKey, {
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
      assert.equal(
        (await db.storage.readConnection(secondId))?.status,
        'active'
      );
      const noResource = await send('/token', {
        client_id: clientId,
        grant_type: 'refresh_token',
        refresh_token: second.refresh_token,
      });
      assert.equal(noResource.status === 200, localClient || !!partnerCallback);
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
    },
    localClient
  );
}

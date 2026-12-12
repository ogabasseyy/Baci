import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import { createInteractionHandler } from './interactions.ts';

const subject = '00000000-0000-4000-8000-000000000002';
const merchantId = '00000000-0000-4000-8000-000000000003';
const tokens = {
  accessToken: 'new-user-access-token',
  refreshToken: 'dedicated-refresh-token',
  expiresAt: Date.now() + 600000,
};

function fixture(
  options: {
    approve?: boolean;
    ownsStore?: boolean;
    scope?: string;
    clientId?: string;
    accessTokenSubject?: string;
    enrolledTarget?: boolean;
    enrolledActorUserId?: string;
  } = {}
) {
  let location = '';
  let pending: unknown = {
    uid: 'onboarding',
    stage: 'upstream',
    transaction: { state: 'verified-state' },
    onboardingClientId: 'chatgpt',
    onboardingState: 'verified-state',
    onboardingScope: 'offline_access openid storefront.read storefront.write',
  };
  const starts: unknown[] = [];
  const approvals: unknown[] = [];
  const grants: unknown[] = [];
  const connections: unknown[] = [];
  const grantScopes: string[] = [];
  const deps = {
    provider: {
      interactionDetails: async () => ({
        uid: 'onboarding',
        params: {
          resource: 'https://usebaci.com/builder/mcp',
          scope:
            options.scope ??
            'openid offline_access storefront.read storefront.write',
          client_id: options.clientId ?? 'chatgpt',
        },
      }),
      Grant: class {
        addOIDCScope() {}
        addResourceScope(_resource: string, scope: string) {
          grantScopes.push(scope);
        }
        async save() {
          return 'grant';
        }
      },
      interactionFinished: async (
        _req: unknown,
        _res: unknown,
        value: unknown
      ) => {
        grants.push(value);
      },
    },
    storage: {
      readTransaction: async () => pending,
      takeTransaction: async () => {
        const value = pending;
        pending = null;
        return value;
      },
      putTransaction: async (_id: string, _browser: string, value: unknown) => {
        pending = value;
      },
      createConnection: async (row: unknown, session: unknown) => {
        connections.push({ row, session });
      },
    },
    upstream: {
      begin: async () => ({
        url: new URL(
          'https://fixture.supabase.co/auth/v1/oauth/authorize?state=verified-state'
        ),
        transaction: { state: 'verified-state' },
      }),
      complete: async () => ({ subject, tokens }),
    },
    issuer: 'https://auth.usebaci.com',
    resource: 'https://usebaci.com/builder/mcp',
    supabase: {
      url: 'https://fixture.supabase.co',
      anonKey: 'public-fixture',
      fetchImpl: async (input: URL | RequestInfo) => {
        const url = new URL(String(input));
        if (url.pathname === '/auth/v1/user')
          return Response.json({ id: options.accessTokenSubject ?? subject });
        assert.equal(url.pathname, '/rest/v1/merchants');
        assert.equal(url.searchParams.get('user_id'), `eq.${subject}`);
        assert.equal(url.searchParams.get('id'), `eq.${merchantId}`);
        return Response.json(
          options.ownsStore === false ? [] : [{ id: merchantId }]
        );
      },
    },
    connectionTtlSeconds: 600,
    pilot: {
      actorUserId: '00000000-0000-4000-8000-000000000001',
      merchantId: '00000000-0000-4000-8000-000000000004',
    },
    createOnboardingStart: (input: unknown) => {
      starts.push(input);
      return new URL(
        'https://usebaci.com/auth/builder-oauth/start?intent=fixture'
      );
    },
    verifyApprovedOnboarding: async (input: unknown) => {
      approvals.push(input);
      return options.approve === false ? null : merchantId;
    },
    readEnrolledTarget: async () =>
      options.enrolledTarget
        ? { actorUserId: options.enrolledActorUserId ?? subject, merchantId }
        : null,
  } as unknown as Parameters<typeof createInteractionHandler>[0];
  const response = {
    setHeader() {},
    writeHead(_status: number, headers?: Record<string, string>) {
      location = headers?.location ?? '';
    },
    end() {},
  } as unknown as ServerResponse;
  const run = (url: string) =>
    createInteractionHandler(deps)(
      {
        method: 'GET',
        url,
        headers: { cookie: '__Host-baci-builder-link=enrollment' },
      } as IncomingMessage,
      response
    );
  return {
    run,
    starts,
    approvals,
    connections,
    grants,
    grantScopes,
    location: () => location,
  };
}

test('finishes the enrolled merchant grant from one verified approval', async () => {
  const f = fixture();
  assert.equal(await f.run('/upstream/callback?state=verified-state'), true);
  assert.deepEqual(f.approvals, []);
  assert.equal(f.location(), '/interaction/onboarding');
  assert.deepEqual(f.connections, []);
  assert.equal(await f.run('/interaction/onboarding'), true);
  assert.deepEqual(f.approvals, [
    {
      subject,
      accessToken: tokens.accessToken,
      state: 'verified-state',
      clientId: 'chatgpt',
    },
  ]);
  assert.deepEqual(f.grantScopes, ['storefront.read storefront.write']);
  assert.deepEqual(f.grants, [
    { login: { accountId: subject }, consent: { grantId: 'grant' } },
  ]);
  assert.equal(f.connections.length, 1);
  const connection = f.connections[0] as {
    row: {
      actorUserId: string;
      allowedMerchantIds: string[];
      allowCreateStore: boolean;
    };
    session: unknown;
  };
  assert.equal(connection.row.actorUserId, subject);
  assert.deepEqual(connection.row.allowedMerchantIds, [merchantId]);
  assert.equal(connection.row.allowCreateStore, false);
  assert.deepEqual(connection.session, tokens);
});

test('rejects a fresh pilot actor without verified approval', async () => {
  const f = fixture({ approve: false });
  assert.equal(await f.run('/upstream/callback?state=verified-state'), true);
  await assert.rejects(f.run('/interaction/onboarding'), /Reconnect Baci/);
  assert.deepEqual(f.connections, []);
});

test('reconnects a previously enrolled owner without repeating the approval receipt', async () => {
  const f = fixture({ approve: false, enrolledTarget: true });
  assert.equal(await f.run('/upstream/callback?state=verified-state'), true);
  assert.equal(await f.run('/interaction/onboarding'), true);
  assert.equal(f.connections.length, 1);
  assert.deepEqual(f.grantScopes, ['storefront.read storefront.write']);
});

test('requires current ownership even for a previously enrolled owner', async () => {
  const f = fixture({ approve: false, enrolledTarget: true, ownsStore: false });
  assert.equal(await f.run('/upstream/callback?state=verified-state'), true);
  await assert.rejects(f.run('/interaction/onboarding'), /Reconnect Baci/);
  assert.deepEqual(f.connections, []);
});

test('does not transfer enrolled approval to a different upstream owner', async () => {
  const f = fixture({
    approve: false,
    enrolledTarget: true,
    enrolledActorUserId: '00000000-0000-4000-8000-000000000009',
  });
  assert.equal(await f.run('/upstream/callback?state=verified-state'), true);
  await assert.rejects(f.run('/interaction/onboarding'), /Reconnect Baci/);
  assert.deepEqual(f.connections, []);
});

test('rejects a callback when the upstream ID token and access token identify different actors', async () => {
  const f = fixture({
    accessTokenSubject: '00000000-0000-4000-8000-000000000009',
  });
  await assert.rejects(
    f.run('/upstream/callback?state=verified-state'),
    /Reconnect Baci/
  );
  assert.deepEqual(f.approvals, []);
  assert.deepEqual(f.grants, []);
  assert.deepEqual(f.connections, []);
});

test('refuses a verified approval if ownership or scopes no longer match', async () => {
  for (const options of [
    { ownsStore: false },
    { scope: 'openid storefront.read' },
    { scope: 'openid storefront.read storefront.write' },
    { clientId: 'another-client' },
  ]) {
    const f = fixture(options);
    await f.run('/upstream/callback?state=verified-state');
    await assert.rejects(f.run('/interaction/onboarding'), /Reconnect Baci/);
    assert.deepEqual(f.connections, []);
    if (options.scope || options.clientId) assert.deepEqual(f.approvals, []);
  }
});

test('starts enrollment with the dedicated upstream authorization and exact outer client', async () => {
  const f = fixture();
  assert.equal(await f.run('/interaction/onboarding'), true);
  assert.equal(
    f.location(),
    'https://usebaci.com/auth/builder-oauth/start?intent=fixture'
  );
  assert.deepEqual(f.starts, [
    {
      state: 'verified-state',
      clientId: 'chatgpt',
      authorizationUrl:
        'https://fixture.supabase.co/auth/v1/oauth/authorize?state=verified-state',
    },
  ]);
});

test('cancels the bound onboarding interaction without authorizing or provisioning', async () => {
  const f = fixture();
  assert.equal(await f.run('/onboarding/cancel?state=verified-state'), true);
  assert.equal(f.location(), '/interaction/onboarding');
  assert.equal(await f.run('/interaction/onboarding'), true);
  assert.deepEqual(f.grants, [
    { error: 'access_denied', error_description: 'Connection declined' },
  ]);
  assert.deepEqual(f.approvals, []);
  assert.deepEqual(f.connections, []);
});

test('rejects cancellation with a state from another interaction', async () => {
  const f = fixture();
  await assert.rejects(
    f.run('/onboarding/cancel?state=untrusted-state'),
    /Reconnect Baci/
  );
  assert.deepEqual(f.grants, []);
  assert.equal(await f.run('/onboarding/cancel?state=verified-state'), true);
  assert.equal(f.location(), '/interaction/onboarding');
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportJWK, generateKeyPair } from 'jose';
import {
  BUILDER_PILOT_ISSUER,
  BUILDER_PILOT_RESOURCE,
} from '../../src/lib/builder-connector/resource.ts';
import { createBuilderProvider } from './provider.ts';
import { createBuilderAuthHandler } from './server.ts';
import { databaseFixture } from './test-fixtures.ts';

const actor = '10000000-0000-4000-8000-000000000001';
const pilotTarget = {
  actorUserId: actor,
  merchantId: '30000000-0000-4000-8000-000000000002',
};

type BrokerFixture = {
  seedOtherOwner(
    jar: Map<string, { value: string; path: string }>
  ): Promise<() => Promise<void>>;
  actor: string;
  pilot?: typeof pilotTarget;
  issuer: string;
  resource: string;
  clientId: string;
  callback: string;
  transportOrigin: string;
  publicKey: Awaited<ReturnType<typeof generateKeyPair>>['publicKey'];
  db: Awaited<ReturnType<typeof databaseFixture>>;
  prompts: string[];
  upstreamState: () => string;
  changeOwnedTarget: (merchantId: string | null) => void;
};

export async function withBrokerFixture(
  isPilot: boolean,
  exercise: (fixture: BrokerFixture) => Promise<void>,
  localClient = false
) {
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
    const cookieKey = randomBytes(32).toString('base64url');
    const provider = await createBuilderProvider(
      {
        issuer,
        resource,
        callback,
        clientId,
        enableLocalCodex: localClient,
        cookieKeys: [cookieKey],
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
      begin: () => {
        expectedState = randomBytes(32).toString('hex');
        return Promise.resolve({
          url: new URL(`https://upstream.invalid/auth?state=${expectedState}`),
          transaction: {
            state: expectedState,
            nonce: 'fixture-nonce',
            verifier: 'fixture-verifier',
            redirectUri: `${issuer}/upstream/callback`,
            createdAt: Date.now(),
          },
        });
      },
      complete: (url: URL, tx: unknown) => {
        assert.equal(
          url.searchParams.get('state'),
          (tx as { state: string }).state
        );
        return Promise.resolve({
          subject: actor,
          tokens: {
            accessToken: 'dedicated-upstream-access',
            refreshToken: 'dedicated-upstream-refresh',
            expiresAt: Date.now() + 300000,
          },
        });
      },
      refresh: async () => ({
        accessToken: 'refreshed',
        refreshToken: 'rotated',
        expiresAt: Date.now() + 300000,
      }),
    };
    let ownedTarget: string | null = pilot?.merchantId ?? null;
    const fakeFetch: typeof fetch = (input) => {
      const url = String(input);
      return Promise.resolve(
        Response.json(
          url.includes('/auth/v1/user')
            ? { id: actor, aud: 'authenticated', role: 'authenticated' }
            : ownedTarget
              ? [{ id: ownedTarget, business_name: 'Orbit Studio' }]
              : []
        )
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
      authenticateDisconnect: () =>
        Promise.reject(new Error('No authenticated browser')),
    });
    await exercise({
      actor,
      pilot,
      issuer,
      resource,
      clientId,
      callback,
      transportOrigin,
      async seedOtherOwner(jar) {
        const prior = new provider.Session();

        prior.loginAccount({ accountId: 'other-owner' });
        prior.grantIdFor(clientId, 'existing-chatgpt-grant');
        await prior.save(3600);
        jar.set('_session', { value: prior.jti, path: '/' });
        jar.set('_session.sig', {
          value: createHmac('sha1', cookieKey)
            .update(`_session=${prior.jti}`)
            .digest('base64url'),
          path: '/',
        });
        return async () => {
          assert.equal(jar.get('_session')?.value, prior.jti);
          const unchanged = await provider.Session.find(prior.jti);
          assert.equal(
            unchanged?.grantIdFor(clientId),
            'existing-chatgpt-grant'
          );
          assert.equal(unchanged?.accountId, 'other-owner');
        };
      },
      publicKey: key.publicKey,
      db,
      prompts,
      upstreamState: () => expectedState,
      changeOwnedTarget: (merchantId) => {
        ownedTarget = merchantId;
      },
    });
  } finally {
    if (server) await new Promise<void>((r) => server?.close(() => r()));
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

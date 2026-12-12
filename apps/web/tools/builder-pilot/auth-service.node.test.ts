import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rootCertificates } from 'node:tls';
import { openPilotAuth } from './auth-service.ts';

const ca = rootCertificates[0];
type Config = Parameters<typeof openPilotAuth>[0];
type Dependencies = NonNullable<Parameters<typeof openPilotAuth>[2]>;

const config = {
  databaseUrl: 'postgresql://synthetic',
  provider: {
    jwks: {
      keys: [
        {
          kty: 'EC',
          crv: 'P-256',
          x: 'x',
          y: 'y',
          alg: 'ES256',
          kid: 'pilot',
          d: 'private',
        },
      ],
    },
  },
} as Config;

test('pilot startup binds the restricted verified TLS pool and exposes only public signing keys', async () => {
  const calls: string[] = [];
  const authRuntime = {} as Awaited<ReturnType<Dependencies['createRuntime']>>;
  const pool = {
    end: async () => {
      calls.push('close');
    },
  } as ReturnType<Dependencies['createPool']>;
  const started = await openPilotAuth(config, ca, {
    createPool(options) {
      calls.push('pool');
      assert.deepEqual(options, {
        connectionString: config.databaseUrl,
        ssl: { rejectUnauthorized: true, ca },
        options: '-c role=baci_builder_auth_storage',
        connectionTimeoutMillis: 10000,
        statement_timeout: 2000,
        lock_timeout: 1000,
        query_timeout: 3000,
        max: 4,
      });
      return pool;
    },
    async verifyRole(value) {
      assert.equal(value, pool);
      calls.push('verify');
    },
    async createRuntime(settings) {
      assert.equal(settings.pool, pool);
      assert.equal(settings.provider, config.provider);
      calls.push('runtime');
      return authRuntime;
    },
  });
  assert.equal(started.authRuntime, authRuntime);
  assert.deepEqual(started.jwks.keys, [
    { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', alg: 'ES256', kid: 'pilot' },
  ]);
  await Promise.all([started.close(), started.close()]);
  assert.deepEqual(calls, ['pool', 'verify', 'runtime', 'close']);
});

test('pilot startup fails closed for invalid CA, role, and runtime failures', async () => {
  for (const failedStage of ['ca', 'role', 'runtime']) {
    const calls: string[] = [];
    const pool = {
      end: async () => {
        calls.push('close');
      },
    } as ReturnType<Dependencies['createPool']>;
    await assert.rejects(
      openPilotAuth(config, failedStage === 'ca' ? 'invalid' : ca, {
        createPool() {
          calls.push('pool');
          return pool;
        },
        async verifyRole() {
          calls.push('verify');
          if (failedStage === 'role')
            throw Error('UNSAFE_AUTH_DATABASE_SESSION');
        },
        async createRuntime() {
          calls.push('runtime');
          throw Error('synthetic sensitive diagnostic');
        },
      }),
      failedStage === 'ca'
        ? /INVALID_PILOT_AUTH_CA/
        : failedStage === 'role'
          ? /UNSAFE_AUTH_DATABASE_SESSION/
          : /PILOT_AUTH_STARTUP_FAILED/
    );
    assert.deepEqual(
      calls,
      failedStage === 'ca'
        ? []
        : failedStage === 'role'
          ? ['pool', 'verify', 'close']
          : ['pool', 'verify', 'runtime', 'close']
    );
  }
});

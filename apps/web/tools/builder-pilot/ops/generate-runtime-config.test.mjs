// @vitest-environment node

import { generateKeyPairSync } from 'node:crypto';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  authInput,
  brokerDb,
  config,
  createProvisioningFixture,
  operator,
  pin,
  runnerConfigDirectory,
  state,
  syntheticCa,
  upstream,
  verifierConfigDirectory,
  verifierDb,
} from './generate-config.test-support.mjs';

const runtimePath = join(config, 'runtime.json');
const runnerPath = join(runnerConfigDirectory, 'runner.json');
const verifierPath = join(verifierConfigDirectory, 'verifier.json');
const caPath = join(verifierConfigDirectory, 'ca.crt');
const verifierInput = join(operator, 'verifier-registration.json');
const digest = 'a'.repeat(64);
let fixture;

beforeEach(() => {
  fixture = createProvisioningFixture();
  fixture.mkdir(config, 410, 411);
  fixture.mkdir(runnerConfigDirectory, 420, 421);
  fixture.mkdir(verifierConfigDirectory, 430, 431);
  fixture.mkdir(operator);
  fixture.mkdir(dirname(pin));
  const key = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  }).privateKey.export({ format: 'jwk' });
  fixture.write(
    join(config, 'auth.json'),
    {
      databaseUrl: brokerDb,
      pilot: {
        actorUserId: authInput.actorUserId,
        merchantId: authInput.merchantId,
      },
      upstream,
      clientId: 'baci-chatgpt-builder-v1',
      callback: authInput.callback,
      signingKeys: [{ ...key, alg: 'ES256', kid: 'synthetic' }],
      cookieKeys: [Buffer.alloc(32, 1).toString('base64url')],
      vault: {
        activeKeyId: 'test',
        keys: { test: Buffer.alloc(32, 2).toString('base64url') },
      },
      supabase: {
        url: 'https://project.example.test',
        anonKey: authInput.publishableKey,
      },
      connectionTtlSeconds: authInput.connectionTtlSeconds,
    },
    0o600,
    410,
    411
  );
  fixture.write(join(config, 'ca.crt'), syntheticCa, 0o600, 410, 411);
  fixture.write(verifierInput, { databaseUrl: verifierDb });
  fixture.write(
    pin,
    {
      format: 'baci.runner-installation-pin/v1',
      toolchainDigest: digest,
      rootfs: { node24: digest, browser: digest },
      runscDigest: digest,
      versions: {
        compilerNode: 'v24.1.0',
        captureNode: 'v24.1.0',
        runsc: 'release-20260101.0',
      },
    },
    0o644
  );
});

afterEach(() => fixture.close());

const generate = (uid) =>
  fixture.run(() => import('./generate-runtime-config.mjs'), uid);

it('installs isolated owner-only runtime, runner, and verifier configuration', async () => {
  expect((await generate()).code).toBe(0);
  const runtime = JSON.parse(fixture.read(runtimePath));
  const runner = JSON.parse(fixture.read(runnerPath));
  const verifier = JSON.parse(fixture.read(verifierPath));
  expect(runner.key).toBe(runtime.runner.key);
  expect(verifier.key).toBe(runtime.verifierKey);
  expect(new Set([runner.key, verifier.key, runtime.buildKey]).size).toBe(3);
  expect(verifier).toMatchObject({
    databaseUrl: verifierDb,
    ownerId: authInput.actorUserId,
    merchantId: authInput.merchantId,
    runner: runtime.runner,
  });
  expect(runner).toMatchObject({ toolchainDigest: digest, pinFile: pin });
  expect(fixture.read(caPath)).toBe(syntheticCa);
  for (const [path, uid, gid] of [
    [runtimePath, 410, 411],
    [runnerPath, 420, 421],
    [verifierPath, 430, 431],
    [caPath, 430, 431],
  ]) {
    const installed = fixture.stat(path);
    expect([installed.uid, installed.gid, installed.mode & 0o777]).toEqual([
      uid,
      gid,
      0o600,
    ]);
  }
  expect(fixture.list(state).sort()).toEqual([
    'config',
    'runner-config',
    'verifier-config',
  ]);
});

it('refuses to replace the first output', async () => {
  fixture.write(runtimePath, 'existing runtime', 0o600, 410, 411);
  expect((await generate()).code).toBe(1);
  expect(fixture.read(runtimePath)).toBe('existing runtime');
  expect(fixture.list(runnerConfigDirectory)).toEqual([]);
  expect(fixture.list(verifierConfigDirectory)).toEqual([]);
});

it('rolls back earlier outputs when the verifier CA is already installed', async () => {
  fixture.write(caPath, 'existing verifier CA', 0o600, 430, 431);
  const result = await generate();
  expect(result.code).toBe(1);
  expect(result.stderr).not.toContain('verifier-password');
  expect(fixture.read(caPath)).toBe('existing verifier CA');
  expect(fixture.list(config).sort()).toEqual(['auth.json', 'ca.crt']);
  expect(fixture.list(runnerConfigDirectory)).toEqual([]);
  expect(fixture.list(verifierConfigDirectory)).toEqual(['ca.crt']);
  expect(fixture.list(state).sort()).toEqual([
    'config',
    'runner-config',
    'verifier-config',
  ]);
});

it('rejects an invalid verifier role without installing any outputs', async () => {
  fixture.write(verifierInput, { databaseUrl: brokerDb });
  expect((await generate()).code).toBe(1);
  expect(fixture.list(config).sort()).toEqual(['auth.json', 'ca.crt']);
  expect(fixture.list(runnerConfigDirectory)).toEqual([]);
  expect(fixture.list(verifierConfigDirectory)).toEqual([]);
});

it('refuses a non-root caller before writing any outputs', async () => {
  expect((await generate(410)).code).toBe(1);
  expect(fixture.list(config).sort()).toEqual(['auth.json', 'ca.crt']);
  expect(fixture.list(runnerConfigDirectory)).toEqual([]);
  expect(fixture.list(verifierConfigDirectory)).toEqual([]);
});

it('copies only the enrollment ID to the isolated verifier', async () => {
  const authPath = join(config, 'auth.json');
  const onboarding = {
    enrollmentId: '33333333-3333-4333-8333-333333333333',
    notBefore: 1_780_000_000_000,
    email: 'pilot@example.test',
    businessName: 'Synthetic Pilot',
    requestedSlug: 'synthetic-pilot',
    key: Buffer.alloc(32, 3).toString('base64url'),
  };
  const auth = { ...JSON.parse(fixture.read(authPath)), onboarding };
  fixture.write(authPath, auth, 0o600, 410, 411);

  expect((await generate()).code).toBe(0);
  const raw = fixture.read(verifierPath);
  expect(JSON.parse(raw).enrollmentId).toBe(onboarding.enrollmentId);
  expect(raw).not.toContain(onboarding.key);
  expect(raw).not.toContain(onboarding.email);
  expect(fixture.read(runnerPath)).not.toContain(onboarding.enrollmentId);
});

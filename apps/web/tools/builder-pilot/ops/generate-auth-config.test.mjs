// @vitest-environment node

import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  authInput,
  brokerDb,
  config,
  createProvisioningFixture,
  operator,
  prior,
  state,
  syntheticCa,
  upstream,
} from './generate-config.test-support.mjs';

const authPath = join(config, 'auth.json');
const caPath = join(config, 'ca.crt');
const envPath = join(operator, 'web.env');
const inputPath = join(operator, 'auth-input.json');
let fixture;

beforeEach(() => {
  fixture = createProvisioningFixture();
  fixture.mkdir(config, 410, 411);
  fixture.mkdir(operator);
  fixture.mkdir(prior);
  fixture.write(inputPath, authInput);
  fixture.write(join(prior, 'broker-db-registration.json'), {
    databaseUrl: brokerDb,
  });
  fixture.write(join(prior, 'upstream-registration.json'), upstream);
  fixture.write(join(prior, 'supabase-root-ca.crt'), syntheticCa);
});

afterEach(() => fixture.close());

const generate = (uid) =>
  fixture.run(() => import('./generate-auth-config.mjs'), uid);

it('installs owner-only auth, CA, and public project settings with their required owners', async () => {
  const result = await generate();
  expect(result.code).toBe(0);
  expect(result.stderr).toBe('');
  const auth = JSON.parse(fixture.read(authPath));
  expect(auth).toMatchObject({
    databaseUrl: brokerDb,
    pilot: {
      actorUserId: authInput.actorUserId,
      merchantId: authInput.merchantId,
    },
    upstream,
    clientId: 'baci-chatgpt-builder-v1',
  });
  expect(auth.cookieKeys[0]).not.toBe(auth.vault.keys['pilot-v1']);
  expect(fixture.read(caPath)).toBe(syntheticCa);
  expect(fixture.read(envPath)).toBe(
    `NEXT_PUBLIC_SUPABASE_URL=https://project.example.test\nNEXT_PUBLIC_SUPABASE_ANON_KEY=${authInput.publishableKey}\n`
  );
  for (const path of [authPath, caPath]) {
    const { uid, gid, mode } = fixture.stat(path);
    expect([uid, gid, mode & 0o777]).toEqual([410, 411, 0o600]);
  }
  const { uid, gid, mode } = fixture.stat(envPath);
  expect([uid, gid, mode & 0o777]).toEqual([0, 0, 0o600]);
  expect(fixture.list(state)).toEqual(['config']);
  expect(fixture.list(operator).sort()).toEqual(['auth-input.json', 'web.env']);
});

it('refuses an existing first output and keeps its contents', async () => {
  fixture.write(envPath, 'existing public configuration');
  expect((await generate()).code).toBe(1);
  expect(fixture.read(envPath)).toBe('existing public configuration');
  expect(fixture.list(config)).toEqual([]);
});

it('rolls back linked outputs if the final secret already exists', async () => {
  fixture.write(authPath, 'existing broker configuration', 0o600, 410, 411);
  const result = await generate();
  expect(result.code).toBe(1);
  expect(result.stderr).not.toContain(upstream.clientSecret);
  expect(fixture.read(authPath)).toBe('existing broker configuration');
  expect(fixture.list(config)).toEqual(['auth.json']);
  expect(fixture.list(operator)).toEqual(['auth-input.json']);
  expect(fixture.list(state)).toEqual(['config']);
});

it('rejects operator input with public filesystem permissions', async () => {
  fixture.write(inputPath, authInput, 0o644);
  expect((await generate()).code).toBe(1);
  expect(fixture.list(config)).toEqual([]);
  expect(fixture.list(operator)).toEqual(['auth-input.json']);
});

it('refuses a non-root caller before writing any outputs', async () => {
  expect((await generate(410)).code).toBe(1);
  expect(fixture.list(config)).toEqual([]);
});

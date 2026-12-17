import assert from 'node:assert/strict';
import { test } from 'vitest';
import { startPreviewPostgres } from './start-preview-postgres.mjs';

test('starts a digest-pinned temporary database and verifies readiness on the owned network', async () => {
  const calls = [];
  await startPreviewPostgres(
    (...args) => calls.push(args),
    'db-one',
    'net-one'
  );
  const [run, probe] = calls;
  assert.deepEqual(run.slice(0, 11), [
    'run',
    '--rm',
    '-d',
    '--name',
    'db-one',
    '--network',
    'net-one',
    '--tmpfs',
    '/var/lib/postgresql/data:rw,size=256m',
    '-e',
    'POSTGRES_HOST_AUTH_METHOD=trust',
  ]);
  assert.match(
    run.at(-1),
    /^mirror\.gcr\.io\/library\/postgres:17-alpine@sha256:[a-f0-9]{64}$/
  );
  assert.deepEqual(probe, [
    'exec',
    'db-one',
    'pg_isready',
    '-h',
    '127.0.0.1',
    '-U',
    'postgres',
  ]);
});

test('propagates container launch failure before probing readiness', async () => {
  const failure = new Error('pull refused');
  const docker = (command) => {
    assert.equal(command, 'run');
    throw failure;
  };
  await assert.rejects(startPreviewPostgres(docker, 'db', 'net'), failure);
});

test('exhaustion rejects after the bounded readiness checks', async () => {
  let probes = 0;
  const delays = [];
  const docker = (command) => {
    if (command === 'exec') {
      probes++;
      throw new Error('starting');
    }
  };
  await assert.rejects(
    startPreviewPostgres(docker, 'db', 'net', async (ms) => delays.push(ms)),
    /Disposable database did not become ready/
  );
  assert.equal(probes, 40);
  assert.deepEqual(delays, Array(39).fill(250));
});

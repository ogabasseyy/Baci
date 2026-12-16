import assert from 'node:assert/strict';
import test from 'node:test';
import { runPostgresContainer } from './run-postgres-container.ts';

const image = `mirror.gcr.io/library/postgres:17-alpine@sha256:${'a'.repeat(64)}`;

test('uses the local mirror image without contacting another registry', () => {
  const calls: string[][] = [];
  runPostgresContainer((...args) => calls.push(args), ['--rm'], image);
  assert.deepEqual(calls, [['run', '--rm', image]]);
});

test('a mirror pull quota failure retries the identical digest once with original options', () => {
  const calls: string[][] = [];
  runPostgresContainer(
    (...args) => {
      calls.push(args);
      if (calls.length === 1)
        throw Object.assign(new Error(), {
          status: 125,
          stderr: 'docker: toomanyrequests: Quota exceeded',
        });
    },
    ['--rm', '--name', 'fixture'],
    image
  );
  assert.deepEqual(calls, [
    ['run', '--rm', '--name', 'fixture', image],
    [
      'run',
      '--rm',
      '--name',
      'fixture',
      image.replace('mirror.gcr.io', 'docker.io'),
    ],
  ]);
});

test('does not retry runtime failures or unpinned images', () => {
  for (const [status, stderr, ref] of [
    [125, 'name already in use', image],
    [1, 'toomanyrequests', image],
    [125, 'toomanyrequests', 'mirror.gcr.io/library/postgres:17'],
  ] as const) {
    let attempts = 0;
    const error = Object.assign(new Error(), { status, stderr });
    assert.throws(
      () =>
        runPostgresContainer(
          () => {
            attempts++;
            throw error;
          },
          [],
          ref
        ),
      error
    );
    assert.equal(attempts, 1);
  }
});

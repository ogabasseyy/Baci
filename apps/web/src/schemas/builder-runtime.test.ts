import assert from 'node:assert/strict';
import { test } from 'vitest';
import { builderRuntimeSchema } from './builder-runtime';

const key = (n: number) => Buffer.alloc(32, n).toString('base64url');
const fixture = {
  runner: {
    endpoint: 'https://runner.example.test/v1/execute',
    key: key(1),
    toolchainDigest: 'a'.repeat(64),
  },
  buildKey: key(2),
  verifierKey: key(3),
  verifierPort: 18800,
};
test('decodes operator keys without accepting malformed or shared keys', () => {
  assert.deepEqual(
    builderRuntimeSchema.parse(fixture).runner.key,
    Buffer.alloc(32, 1)
  );
  for (const update of [
    { buildKey: key(1) },
    { verifierKey: 'bad' },
    { verifierPort: 0 },
    { extra: true },
  ]) {
    assert.equal(
      builderRuntimeSchema.safeParse({ ...fixture, ...update }).success,
      false
    );
  }
});

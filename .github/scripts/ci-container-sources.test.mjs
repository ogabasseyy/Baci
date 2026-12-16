import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function source(path) {
  return readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
}

test('shipping prefetch and database fixtures run the same pinned Postgres image', () => {
  const image = source('.github/workflows/ci.yml').match(/mirror\.gcr\.io\/library\/postgres:17-alpine@sha256:[a-f0-9]{64}/)?.[0];
  assert.ok(image);
  for (const path of [
    'apps/web/tools/builder-auth/test-fixtures.ts',
    'apps/web/tools/builder-oauth-spike/upstream-fixture.mjs',
    'supabase/tests/shipping-quote-proof-postgres-test-harness.mjs',
  ]) {
    assert.ok(source(path).includes("'" + image + "'"), path);
  }
});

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
    'supabase/tests/run-cache-invalidation-outbox-test.sh',
    'supabase/tests/run-gigl-monitor-backfill-repair-test.sh',
    'supabase/tests/run-gigl-tracking-retry-repair-test.sh',
    'supabase/tests/run-merchant-invoice-partial-payment-review-index-test.sh',
    'supabase/tests/run-order-refund-claim-manual-concurrency-test.sh',
    'supabase/tests/run-order-shipment-booking-permissions-test.mjs',
    'supabase/tests/run-paystack-reference-claim-concurrency-test.sh',
    'supabase/tests/run-serialized-variant-inventory-concurrency-test.sh',
    'supabase/tests/run-storefront-order-private-schema-boundary-test.sh',
    'supabase/tests/shipping-quote-proof-postgres-test-harness.mjs',
  ]) {
    assert.ok(source(path).includes(image), path);
  }
});

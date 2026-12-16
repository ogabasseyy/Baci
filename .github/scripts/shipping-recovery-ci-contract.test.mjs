import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';

test('migration-only recovery changes cannot skip the PostgreSQL quality gate', () => {
  const filters = parse(readFileSync(new URL('../filters/ci.yml', import.meta.url), 'utf8'));
  for (const path of [
    'supabase/migrations/*customer_checkout_shipping_recovery*',
    'supabase/tests/*recovery*',
    'supabase/tests/extract-sql-function-definition*',
    'supabase/tests/shipping-quote-proof-postgres-test-harness.mjs',
    '.github/scripts/shipping-recovery-ci-contract.test.mjs',
  ]) assert.ok(filters.web.includes(path), `missing web gate pattern ${path}`);
});

test('the quality gate enables real recovery PostgreSQL tests before test-plan shortcuts', () => {
  const workflow = parse(readFileSync(new URL('../workflows/ci.yml', import.meta.url), 'utf8'));
  const steps = workflow.jobs['quality-test'].steps;
  const index = steps.findIndex((step) => step.name === 'Verify authenticated shipping recovery in PostgreSQL');
  assert.ok(index >= 0, 'missing real PostgreSQL recovery step');
  const step = steps[index];
  assert.equal(step.env.BACI_SHIPPING_QUOTE_POSTGRES, '1');
  assert.equal(step.if, "needs.changes.outputs.web == 'true'", 'the actor permission suite stays web-scoped without test-plan shortcuts');
  assert.ok(index < steps.findIndex((candidate) => candidate.name === 'Run Tests'));
  for (const suite of [
    'shipping-quote-route-proof.postgres.test.ts',
    'customer-checkout-shipping-recovery-acl.postgres.test.ts',
    'customer-checkout-shipping-recovery.postgres.test.ts',
    'customer-checkout-shipping-recovery-concurrency.postgres.test.ts',
    'prepare-checkout-shipping-recovery.postgres.test.ts',
    'customer-checkout-shipping-recovery-quantity.postgres.test.ts',
    'customer-checkout-shipping-recovery-aliases.postgres.test.ts',
    'customer-checkout-shipping-recovery-delivery.postgres.test.ts',
    'customer-checkout-shipping-recovery-retry.postgres.test.ts',
    'customer-checkout-shipping-recovery-backstop.postgres.test.ts',
    'customer-checkout-shipping-recovery-reconciliation.postgres.test.ts',
  ]) assert.ok(step.run.includes(`src/lib/shipping/${suite}`), `missing ${suite}`);
  const suiteLines = step.run.trim().split('\n').filter((line) => line.includes('.postgres.test.ts'));
  for (const line of suiteLines.slice(0, -1)) {
    assert.ok(line.trimEnd().endsWith('\\'), `missing shell continuation: ${line}`);
  }
  assert.ok(step.run.includes('extract-sql-function-definition.test.mjs'));
});

test('shipping suites prepare their Docker image before starting one fixture at a time', () => {
  const workflow = parse(readFileSync(new URL('../workflows/ci.yml', import.meta.url), 'utf8'));
  const step = workflow.jobs['quality-test'].steps.find((candidate) => candidate.name === 'Verify authenticated shipping recovery in PostgreSQL');
  const harness = readFileSync(new URL('../../supabase/tests/shipping-quote-proof-postgres-test-harness.mjs', import.meta.url), 'utf8');
  const image = harness.match(/'(mirror\.gcr\.io\/library\/postgres:17-alpine@sha256:[a-f0-9]{64})'/)?.[1];
  assert.ok(image, 'missing fixture image');
  const warmup = step.run.indexOf(`image=${image}\ndocker image inspect "$image" >/dev/null 2>&1 || docker pull "$image"`);
  const run = step.run.indexOf('vitest run --maxWorkers=1');
  assert.ok(warmup >= 0 && run > warmup, 'prepare the fixture before Vitest starts its hook timeout');
});

test('the migration runner enables every recovery PostgreSQL suite from the quality gate', () => {
  const workflow = parse(readFileSync(new URL('../workflows/ci.yml', import.meta.url), 'utf8'));
  const step = workflow.jobs['quality-test'].steps.find((step) => step.name === 'Verify authenticated shipping recovery in PostgreSQL');
  const runner = readFileSync(new URL('./run-migration-applier-tests.sh', import.meta.url), 'utf8');
  const command = runner.split('\n').find((line) => line.includes('vitest run') && line.includes('customer-checkout-shipping-recovery.postgres.test.ts'));
  assert.ok(command, 'missing migration-runner recovery invocation');
  assert.match(command, /^BACI_SHIPPING_QUOTE_POSTGRES=1 /);
  const suites = step.run.match(/src\/lib\/shipping\/[\w.-]+\.postgres\.test\.ts/g);
  const runnerSuites = command.match(/src\/lib\/shipping\/[\w.-]+\.postgres\.test\.ts/g);
  assert.ok(suites?.length >= 14);
  for (const suite of suites) assert.ok(command.includes(suite), `migration runner missing ${suite}`);
  for (const suite of runnerSuites ?? []) assert.ok(suites.includes(suite), `quality gate missing ${suite}`);
  assert.ok(command.includes('shipping-quote-route-proof.postgres.test.ts'));
});

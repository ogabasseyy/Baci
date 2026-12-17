import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ci } from './workflow-contract-support.mjs';
import { resolveImpact } from './impact.mjs';

const base = 'a'.repeat(40);
const web = 'apps/web/src/lib/seo/product.ts';
const admin = 'apps/mobile-admin/hooks/useBuilderConfig.ts';
const storefront = 'apps/mobile-storefront/app/cart.tsx';
const impact = (paths, overrides) => resolveImpact({
  event: 'push', ref: 'refs/heads/main', base,
  diff: () => paths.map(path => ({ status: 'M', path })),
  verify: async sha => assert.equal(sha, base), ...overrides,
});

test('only an exact green main base and a narrow module diff permit scoped main checks', async () => {
  for (const [path, app] of [[web, 'web'], ['apps/web/src/lib/foo.test.ts', 'web'], [admin, 'mobile_admin'], [storefront, 'mobile_storefront']]) {
    const scope = await impact([path]);
    assert.equal(scope.main_app, app);
    assert.equal(scope.main_base, base);
  }
  for (const files of [[], [web, admin], ['apps/web/src/lib/assets.json'], ['apps/web/vitest.config.ts'],
    ['apps/web/src/lib/seo/vite.config.ts'], ['apps/web/vitest.setup.shared.ts'], ['apps/web/src/test/setup.ts'], ['.github/workflows/ci.yml'], ['supabase/migrations/000.sql'],
    ['packages/shared/src/index.ts'], [web, 'docs/notes.md'], ['pnpm-lock.yaml'], ['other-app/a.ts']]) {
    assert.equal((await impact(files)).main_base, '', files.join(','));
  }
  for (const overrides of [
    { event: 'schedule' }, { event: 'merge_group' }, { event: 'workflow_dispatch' },
    { base: 'untrusted' }, { base: '0'.repeat(40) }, { ref: 'refs/heads/other' },
    { diff: () => [{ path: web, status: 'D' }] }, { diff: () => { throw Error('not ancestor'); } },
    { verify: async () => { throw Error('cancelled or failed'); } },
  ]) {
    const result = await impact([web], overrides);
    assert.equal(result.main_base, '');
    assert.equal(result.checkout_browser, true);
    assert.equal(result.hook_tests, true);
  }
});

test('checkout coverage includes harnesses, commerce code, shared dependencies and unknown inputs', async () => {
  const pr = (files) => impact(files, { event: 'pull_request', verify: assert.fail });
  for (const path of ['apps/web/src/app/checkout/page.tsx', 'apps/web/src/lib/payments/verify.ts',
    'apps/web/src/hooks/cart/index.ts', 'apps/web/src/app/api/shipping/route.ts',
    'apps/web/src/components/ui/input.tsx', 'apps/web/tests/checkout-browser/setup.ts',
    'apps/web/tests/oxygen-cookie-harness/page.pw.ts', 'apps/web/tests/oxygen-policy-browser/spec.pw.ts',
    'packages/shared/src/order.ts', 'pnpm-lock.yaml', '.github/workflows/checkout-browser.yml', 'unknown']) {
    assert.equal((await pr([web, path])).checkout_browser, true, path);
  }
  for (const path of [admin, storefront, web, 'apps/web/src/app/dashboard/settings/page.tsx', 'docs/guide.md']) {
    assert.equal((await pr([path])).checkout_browser, false, path);
  }
  assert.equal((await pr([])).checkout_browser, true);
  assert.equal((await pr([web])).hook_tests, false);
  assert.equal((await pr(['lefthook.yml'])).hook_tests, true);
  assert.equal((await pr(['.github/scripts/lefthook-behind-base.test-support.mjs'])).hook_tests, true);
});

test('CI computes one plan and uses the verified base for filters, lint, types and tests', () => {
  const steps = ci.jobs.changes.steps;
  assert.match(steps.find(s => s.id === 'impact').run, /review-first-ci\/impact.mjs/);
  assert.match(steps.find(s => s.id === 'filter').with.base, /impact.outputs.main_base/);
  assert.match(steps.find(s => s.name === 'Test pre-push behind-base guard').if, /impact.outputs.hook_tests/);
  assert.ok(ci.on.schedule.length);
  for (const [id, name] of [['quality-test','Run Tests'], ['quality-lint','Run Lint'], ['quality-typecheck','Run Typecheck']]) {
    const step = ci.jobs[id].steps.find(s => s.name === name);
    assert.equal(step.env.TURBO_SCM_BASE, '${{ needs.changes.outputs.diff_base }}');
    assert.equal(step.env.EVENT_NAME, '${{ needs.changes.outputs.plan_event }}');
  }
  const source = readFileSync('.github/workflows/ci.yml','utf8');
  assert.equal(source.match(/node \.github\/scripts\/resolve-ci-test-plan\.mjs --event/g).length, 1);
  assert.equal(ci.jobs['quality-test'].steps.find(s => s.name === 'Run Tests').env.TEST_PLAN_MODE,
    '${{ needs.changes.outputs.test_plan_mode }}');
});

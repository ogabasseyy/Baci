import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { evaluateExpression } from './expression.mjs';
import { ci } from './workflow-contract-support.mjs';

const step = ci.jobs.quality.steps.find((s) => s.name === 'Verify split quality gate results');
const success = Object.fromEntries(Object.keys(step.env)
  .filter((key) => key.endsWith('_RESULT')).map((key) => [key, 'success']));
function verify(overrides) {
  return spawnSync('bash', ['-c', step.run], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH, ...success,
      TEST_PLAN_MODE: 'full-affected', MOBILE_ADMIN_CHANGED: 'false',
      MOBILE_STOREFRONT_CHANGED: 'false', WEB_CHANGED: 'false', QUIZ_DB_CHANGED: 'false',
      ...overrides,
    },
  }).status;
}

test('mobile admin changes run the affected package tests and compiler even without a web change', () => {
  for (const id of ['quality-test', 'quality-typecheck']) {
    const condition = ci.jobs[id].if;
    const runs = (stage) => Boolean(evaluateExpression(condition, {
      'needs.changes.outputs.stage': stage, 'needs.changes.outputs.test_plan_mode': 'full-affected',
      'needs.changes.outputs.mobile_admin': 'true', 'needs.changes.outputs.mobile_storefront': 'false',
      'needs.changes.outputs.web': 'false',
    }));
    assert.equal(runs('full'), true, id);
    assert.equal(runs('quick'), false, id);
  }
});

test('scope and result for each additional gate reach the aggregate', () => {
  for (const [id, name, flag] of [
    ['checkout-regression', 'CHECKOUT_BROWSER', 'checkout_browser'],
    ['cwv-runner-contracts', 'CWV_RUNNER_CONTRACTS', 'cwv_runner'],
    ['quality-migration-applier', 'MIGRATION_APPLIER', 'deploy_scripts'],
  ]) {
    assert.ok(ci.jobs.quality.needs.includes(id));
    assert.equal(step.env[name + '_RESULT'], "${{ needs['" + id + "'].result }}");
    assert.equal(step.env[flag.toUpperCase() + '_CHANGED'], '${{ needs.changes.outputs.' + flag + ' }}');
  }
});

test('unexpected skips fail even when every other job passed', () => {
  for (const [flag, required] of Object.entries({
    MOBILE_ADMIN: ['MOBILE_QUALITY', 'TYPECHECK', 'TEST', 'MISC'],
    MOBILE_STOREFRONT: ['TYPECHECK', 'TEST', 'MISC'],
    WEB: ['WEB_TEST', 'TEST', 'TYPECHECK', 'REPO_SCANS', 'MISC'],
    CHECKOUT_BROWSER: ['CHECKOUT_BROWSER'],
    CWV_RUNNER: ['CWV_RUNNER_CONTRACTS'],
    DEPLOY_SCRIPTS: ['MIGRATION_APPLIER', 'MISC'],
    QUIZ_DB: ['DB_REPLAY', 'DISPOSABLE_SQL', 'MIGRATION_APPLIER', 'MISC'],
  })) {
    assert.equal(verify({ [flag + '_CHANGED']: 'true' }), 0);
    for (const job of required) {
      assert.equal(verify({ [flag + '_CHANGED']: 'true', [job + '_RESULT']: 'skipped' }), 1, job);
    }
  }
  assert.equal(verify({ CHECKOUT_BROWSER_CHANGED: 'false', CHECKOUT_BROWSER_RESULT: 'skipped' }), 0);
  assert.equal(verify({ CHECKOUT_BROWSER_RESULT: 'failure' }), 1);
  assert.equal(verify({ WEB_CHANGED: 'true', TEST_PLAN_MODE: 'targeted-web-vitest', WEB_TEST_RESULT: 'skipped' }), 0);
  assert.equal(verify({ WEB_CHANGED: 'true', TEST_PLAN_MODE: 'config-smoke', TEST_RESULT: 'skipped' }), 1);
  assert.equal(verify({ GITHUB_EVENT_NAME: 'pull_request', SILENT_REVERT_GUARD_RESULT: 'skipped' }), 1);
});

test('missing or unrecognised planner outputs cannot bypass the web test matrix', () => {
  for (const mode of ['', 'new-untested-plan']) {
    assert.equal(verify({ WEB_CHANGED: 'true', TEST_PLAN_MODE: mode, WEB_TEST_RESULT: 'skipped' }), 1);
  }
});

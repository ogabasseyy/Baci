import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import test from 'node:test';
import YAML from 'yaml';
import { evaluateExpression } from './review-first-ci/expression.mjs';

const ci = YAML.parse(readFileSync(new URL('../workflows/ci.yml', import.meta.url), 'utf8'));
const filters = YAML.parse(readFileSync(new URL('../filters/ci.yml', import.meta.url), 'utf8'));

test('ci.yml coalesces pull_request and push-to-main runs while keeping merge_group and workflow_dispatch non-cancelling', () => {
  const group = (event) => evaluateExpression(ci.concurrency.group.slice('ci-'.length), {
    'github.event_name': event, 'github.ref': 'refs/heads/main',
  });
  assert.equal(group('schedule'), 'nightly');
  assert.equal(group('push'), 'refs/heads/main');
  const cancels = (eventName, ref = 'refs/heads/main') =>
    Boolean(evaluateExpression(ci.concurrency['cancel-in-progress'], { 'github.event_name': eventName, 'github.ref': ref }));

  assert.equal(cancels('pull_request', 'refs/pull/42/merge'), true);
  assert.equal(cancels('push', 'refs/heads/main'), true);
  assert.equal(cancels('push', 'refs/heads/feature'), false);
  assert.equal(cancels('merge_group', 'refs/heads/gh-readonly-queue/main/pr-1'), false);
  assert.equal(cancels('workflow_dispatch', 'refs/heads/main'), false);

  const filterStep = ci.jobs.changes.steps.find((s) => s.id === 'filter');
  const gateStep = ci.jobs.changes.steps.find((s) => s.id === 'gate');
  assert.equal(gateStep.env.GITHUB_REF, '${{ github.ref }}');
  assert.equal(Boolean(evaluateExpression(filterStep.if, { 'github.event_name': 'push', 'github.ref': 'refs/heads/main' })), false);
  assert.equal(Boolean(evaluateExpression(filterStep.if, { 'github.event_name': 'pull_request', 'github.ref': 'refs/pull/42/merge' })), true);
});

test('quality-migration-applier runs on quiz_db/deploy_scripts changes in full stage, skipping unrelated pushes and PRs', () => {
  const expr = ci.jobs['quality-migration-applier'].if;
  const base = {
    'needs.changes.outputs.web': 'true',
    'needs.changes.outputs.mobile_storefront': 'true',
    'needs.changes.outputs.mobile_admin': 'true',
    'needs.changes.outputs.quiz_db': 'false',
    'needs.changes.outputs.deploy_scripts': 'false',
    'needs.changes.outputs.test_plan_mode': 'full-affected',
    'needs.changes.outputs.stage': 'full',
    'github.event_name': 'pull_request',
  };
  const evalJob = (over = {}) => Boolean(evaluateExpression(expr, { ...base, ...over }));

  assert.equal(evalJob(), false);
  assert.equal(evalJob({ 'needs.changes.outputs.quiz_db': 'true' }), true);
  assert.equal(evalJob({ 'needs.changes.outputs.deploy_scripts': 'true' }), true);
  assert.equal(evalJob({ 'github.event_name': 'push' }), false);
  assert.equal(evalJob({ 'github.event_name': 'push', 'needs.changes.outputs.quiz_db': 'true' }), true);
  assert.equal(evalJob({ 'github.event_name': 'merge_group' }), true);
  assert.equal(evalJob({ 'needs.changes.outputs.quiz_db': 'true', 'needs.changes.outputs.stage': 'quick' }), false);
  assert.equal(evalJob({ 'needs.changes.outputs.quiz_db': 'true', 'needs.changes.outputs.test_plan_mode': 'config-smoke' }), false);
});

test('mobile-storefront-only PRs skip web build, production typecheck, and repo scans while running lint, typecheck, Jest, and guardrails', () => {
  const matches = (group, file) => filters[group].some((pattern) => matchesGlob(file, pattern));
  for (const file of [
    'apps/mobile-storefront/app/index.tsx',
    'apps/mobile-storefront/components/Cart.tsx',
    'apps/mobile-storefront/lib/api.ts',
    'apps/mobile-storefront/package.json',
    'apps/mobile-storefront/app.config.ts',
  ]) {
    assert.equal(matches('mobile_storefront', file), true, file);
    assert.equal(matches('web', file), false, `${file} must not trigger web`);
  }
  assert.equal(matches('web', 'apps/mobile-storefront/assets/quiz/q1.png'), true);
  assert.ok(filters.web.includes('.github/scripts/ci-lean-pipeline-contract.test.mjs'));

  const storefrontContext = {
    'github.event_name': 'pull_request',
    'github.event.pull_request.head.repo.full_name': 'ogabasseyy/Baci',
    'github.repository': 'ogabasseyy/Baci',
    'needs.changes.outputs.web': 'false',
    'needs.changes.outputs.mobile_storefront': 'true',
    'needs.changes.outputs.mobile_admin': 'false',
    'needs.changes.outputs.quiz_db': 'false',
    'needs.changes.outputs.cwv_runner': 'false',
    'needs.changes.outputs.deploy_scripts': 'false',
    'needs.changes.outputs.piggyvest_runbook': 'false',
    'needs.changes.outputs.agent_gate_scripts': 'false',
    'needs.changes.outputs.test_plan_mode': 'targeted-storefront-jest',
    'needs.changes.outputs.stage': 'full',
  };
  const runsJob = (jobId) => Boolean(evaluateExpression(ci.jobs[jobId].if ?? 'true', storefrontContext));
  assert.equal(runsJob('quality-lint'), true);
  assert.equal(runsJob('quality-typecheck'), true);
  assert.equal(runsJob('quality-test'), true);
  assert.equal(runsJob('quality-misc'), true);
  assert.equal(runsJob('quality-typecheck-build'), false);
  assert.equal(runsJob('quality-test-web'), false);
  assert.equal(runsJob('quality-repo-scans'), false);
  assert.equal(runsJob('quality-migration-applier'), false);

  const stepRuns = (jobId, name) =>
    Boolean(evaluateExpression(ci.jobs[jobId].steps.find((s) => s.name === name).if ?? 'true', storefrontContext));
  assert.equal(stepRuns('quality-misc', 'Verify Quiz Assets'), true);
  assert.equal(stepRuns('quality-misc', 'Run Knip Dead Code Check'), false);
  assert.equal(stepRuns('quality-misc', 'Run Storefront Guardrail Unit Tests'), true);
  assert.equal(stepRuns('quality-typecheck', 'Install isolated builder auth typecheck dependencies'), false);
  assert.equal(stepRuns('quality-typecheck', 'Run isolated builder auth tests'), false);
  assert.equal(stepRuns('quality-test', 'Verify authenticated shipping recovery in PostgreSQL'), false);
  const webBuildStep = ci.jobs.build.steps.find((s) => s.run?.includes('pnpm --filter @baci/web build:ci'));
  assert.equal(Boolean(evaluateExpression(webBuildStep.if, storefrontContext)), false);

  const gate = spawnSync('bash', [new URL('./verify-quality-gate.sh', import.meta.url).pathname], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      CHANGES_RESULT: 'success',
      CWV_RUNNER_CONTRACTS_RESULT: 'skipped',
      LINT_RESULT: 'success',
      TYPECHECK_RESULT: 'success',
      TYPECHECK_BUILD_RESULT: 'skipped',
      REPO_SCANS_RESULT: 'skipped',
      MIGRATION_APPLIER_RESULT: 'skipped',
      TEST_RESULT: 'success',
      MISC_RESULT: 'success',
      DB_REPLAY_RESULT: 'skipped',
      DISPOSABLE_SQL_RESULT: 'skipped',
      WEB_TEST_RESULT: 'skipped',
      MOBILE_QUALITY_RESULT: 'success',
      SILENT_REVERT_GUARD_RESULT: 'success',
      QUIZ_APPROVAL_RESULT: 'skipped',
      QUIZ_DB_CHANGED: 'false',
      WEB_CHANGED: 'false',
      MOBILE_ADMIN_CHANGED: 'false',
      MOBILE_STOREFRONT_CHANGED: 'true',
      TEST_PLAN_MODE: 'targeted-storefront-jest',
    },
  });
  assert.equal(gate.status, 0, gate.stdout + gate.stderr);
});

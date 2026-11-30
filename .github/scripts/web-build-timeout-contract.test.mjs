import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import YAML from 'yaml';
import { evaluateExpression } from './review-first-ci/expression.mjs';

test('gives the bounded storefront build enough time to finish page-data collection', async () => {
  const workflow = YAML.parse(await readFile('.github/workflows/ci.yml', 'utf8'));

  // The name is an expression (review-first CI defers it under another name for
  // same-repository pull requests); every normal run keeps the required name.
  assert.equal(evaluateExpression(workflow.jobs.build.name, { 'github.event_name': 'push' }), 'Build');
  assert.match(workflow.jobs.build['timeout-minutes'], /&& 75 \|\| 45/);
});

test('keeps pull-request builds offline from production Supabase', async () => {
  const workflow = YAML.parse(await readFile('.github/workflows/ci.yml', 'utf8'));
  const buildStep = workflow.jobs.build.steps.find(({ run }) =>
    run?.includes('pnpm --filter @baci/web build:ci')
  );

  assert.ok(buildStep, 'expected the Build job to invoke the web build');
  assert.deepEqual(buildStep.env, {
    NODE_OPTIONS: '--max_old_space_size=8192',
    NEXT_PUBLIC_SUPABASE_URL: 'https://placeholder.supabase.co',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'placeholder-anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'placeholder-service-key',
    SUPABASE_JWT_SECRET: 'placeholder-jwt-secret',
  });
});


test('renders every page after compiling so prerender errors fail the pull request', async () => {
  const workflow = YAML.parse(await readFile('.github/workflows/ci.yml', 'utf8'));
  const { steps } = workflow.jobs.build;
  const compile = steps.findIndex((step) => step.run === 'pnpm --filter @baci/web build:ci');
  const prerender = steps.findIndex(
    (step) => step.run === 'pnpm --filter @baci/web build:ci:prerender'
  );

  assert.ok(compile >= 0, 'expected the Build job to compile the web app');
  assert.ok(prerender > compile, 'the prerender pass reuses the compile output');
  // Same run condition and same placeholder-only environment as the compile step: no production
  // secret may reach pull-request code, and a failure must fail the required Build check.
  assert.equal(steps[prerender].if, steps[compile].if);
  assert.deepEqual(steps[prerender].env, steps[compile].env);
  assert.equal(steps[prerender]['continue-on-error'], undefined);

  const { scripts } = JSON.parse(await readFile('apps/web/package.json', 'utf8'));
  assert.match(scripts['build:ci:prerender'], /^BACI_STOREFRONT_BUILD_READS=empty /);
  assert.match(scripts['build:ci:prerender'], /--experimental-build-mode=generate$/);
});

test('reclaims hosted-runner disk before dependency and Next cache restoration', async () => {
  const workflow = YAML.parse(await readFile('.github/workflows/ci.yml', 'utf8'));
  const steps = workflow.jobs.build.steps;
  const reclaim = steps.findIndex((step) => step.name === 'Reclaim unused hosted-runner SDK space');
  const dependencies = steps.findIndex((step) => step.uses === './.github/actions/pnpm-install-cached');
  const cache = steps.findIndex((step) => step.id === 'next-cache');
  assert.ok(reclaim >= 0, 'build archives need disk preparation before extraction');
  assert.ok(reclaim < dependencies && reclaim < cache);
  assert.match(workflow.jobs.build['runs-on'], /'ubuntu-24\.04'/);
  assert.match(steps[reclaim].if, /runner\.environment\s*==\s*'github-hosted'/);
  assert.equal(steps[reclaim].run, 'bash .github/scripts/reclaim-hosted-build-space.sh');
  const cleanup = await readFile('.github/scripts/reclaim-hosted-build-space.sh', 'utf8');
  assert.match(cleanup, /sudo rm -rf -- \/usr\/share\/dotnet \/usr\/local\/lib\/android \/opt\/ghc/);
  assert.doesNotMatch(cleanup, /rm[^\n]*(?:node_modules|GITHUB_WORKSPACE|\.next)/);
});

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

import YAML from 'yaml';

import { assertWorkflowContract } from './cwv-runner-authority-runtime.mjs';

const root = new URL('../..', import.meta.url);
const workflowSourceNames = (names) => names.filter((name) => /\.ya?ml$/i.test(name));
const filterPaths = (source, name) => {
  const match = source.match(new RegExp(`^${name}:\\n(?<paths>(?:  - .+\\n?)+)`, 'm'));

  return match?.groups?.paths ?? '';
};
const readRepositorySources = async () => {
  const workflows = Object.fromEntries(await Promise.all(workflowSourceNames(await readdir(new URL('.github/workflows/', root))).map(async (name) => [name, await readFile(new URL(`.github/workflows/${name}`, root), 'utf8')])));
  return {
    actionlint: await readFile(new URL('.github/actionlint.yaml', root), 'utf8'),
    actionlintWorkflow: workflows['actionlint.yml'],
    authoritySources: {
      authority: await readFile(new URL('.github/scripts/cwv-runner-authority.mjs', root), 'utf8'),
      canonical: await readFile(new URL('.github/scripts/canonical-json.mjs', root), 'utf8'),
      core: await readFile(new URL('.github/scripts/cwv-runner-authority-core.mjs', root), 'utf8'),
      filters: await readFile(new URL('.github/scripts/cwv-runner-authority-filters.mjs', root), 'utf8'),
      policy: await readFile(new URL('.github/scripts/policy.schema.mjs', root), 'utf8'),
      runtime: await readFile(new URL('.github/scripts/cwv-runner-authority-runtime.mjs', root), 'utf8'),
      stable: await readFile(new URL('.github/scripts/cwv-runner-stable-attestation-builder.mjs', root), 'utf8'),
    },
    ciFilter: await readFile(new URL('.github/filters/ci.yml', root), 'utf8'),
    deploy: workflows['deploy.yml'],
    deployFilter: await readFile(new URL('.github/filters/deploy.yml', root), 'utf8'),
    workflows,
  };
};

test('CI and deploy gate every direct CWV dependency and aggregate its contract result', async () => {
  const { ciFilter, deployFilter, workflows } = await readRepositorySources();
  const ci = YAML.parse(workflows['ci.yml']);
  const deploy = YAML.parse(workflows['deploy.yml']);
  const requiredPaths = [
    'infra/cwv-runner/**',
    '.github/workflows/**',
    '.github/scripts/canonical-json.mjs',
    '.github/scripts/policy.json',
    '.github/scripts/policy.schema.mjs',
    '.github/scripts/actionlint-runner-label-contract.test.mjs',
    'biome.json',
    'pnpm-workspace.yaml',
  ];

  assert.equal(
    deploy.jobs.changes.steps.find((step) => step.id === 'filter').with.filters,
    '.github/filters/deploy.yml',
  );
  assert.equal(
    ci.jobs.changes.steps.find((step) => step.id === 'filter').with.filters,
    '.github/filters/ci.yml',
  );
  for (const source of [ciFilter, deployFilter]) {
    const paths = filterPaths(source, 'cwv_runner');
    for (const path of requiredPaths) assert.ok(paths.includes(`'${path}'`), `${path} must trigger the CWV contract gate`);
  }
  for (const workflow of [ci, deploy]) {
    assert.match(
      workflow.jobs['cwv-runner-contracts'].steps.find((step) => step.name === 'Run CWV runner contract tests').run,
      /\.github\/scripts\/actionlint-runner-label-contract\.test\.mjs/,
    );
  }

  const quality = ci.jobs.quality;
  assert.ok(quality.needs.includes('cwv-runner-contracts'));
  const aggregator = quality.steps.find((step) => step.name === 'Verify split quality gate results');
  assert.ok(aggregator, 'the quality job must keep its split-gate aggregator step');
  assert.equal(
    aggregator.env.CWV_RUNNER_CONTRACTS_RESULT,
    "${{ needs['cwv-runner-contracts'].result }}",
  );
  const aggregatorScript = aggregator.run.match(/bash (\.github\/scripts\/verify-quality-gate\.sh)\s*$/)?.[1];
  assert.match(
    aggregatorScript ? await readFile(new URL(aggregatorScript, root), 'utf8') : aggregator.run,
    /"\$CWV_RUNNER_CONTRACTS_RESULT"/,
  );
  assert.doesNotMatch(
    deploy.jobs['deploy-production'].if,
    /cwv_runner/,
    'runner-only main pushes must not deploy production',
  );
  assert.match(
    deploy.jobs['deploy-production'].if,
    /github\.event_name == 'workflow_dispatch' \|\| needs\.changes\.outputs\.web == 'true'/,
    'production deployment must remain available for manual dispatch or web changes',
  );
});

test('workflow discovery includes portable YAML file names and extensions', () => {
  assert.deepEqual(workflowSourceNames(['attest.yml', 'deploy.yaml', 'CI_WORKFLOW.YAML', 'release.candidate.yml', '.hidden.yml', 'release candidate (v2)!.yaml', 'café 日本語.yml', 'notes.yaml.bak', 'readme.md']), ['attest.yml', 'deploy.yaml', 'CI_WORKFLOW.YAML', 'release.candidate.yml', '.hidden.yml', 'release candidate (v2)!.yaml', 'café 日本語.yml']);
});

test('repository closure rejects actionlint label drift, block-list selectors in hidden workflows, or deploy-filter drift', async () => {
  const source = await readFile(new URL('.github/workflows/cwv-runner-attestation.yml', root), 'utf8');
  const { workflowActions } = JSON.parse(await readFile(new URL('.github/scripts/policy.json', root), 'utf8'));
  const repositorySources = await readRepositorySources();
  await assertWorkflowContract(source, { workflowActions, repositorySources });
  for (const label of ['baci-private-ci', 'baci-private-control', 'baci-private-scan', 'baci-cwv-measurement']) {
    const actionlint = repositorySources.actionlint.replace(`    - ${label}\n`, '');
    await assert.rejects(assertWorkflowContract(source, {
      workflowActions, repositorySources: { ...repositorySources, actionlint },
    }), /actionlint/, label);
  }
  const extraLabel = `${repositorySources.actionlint.trimEnd()}\n    - unapproved-runner\n`;
  await assert.rejects(assertWorkflowContract(source, {
    workflowActions, repositorySources: { ...repositorySources, actionlint: extraLabel },
  }), /actionlint/);
  for (const name of ['.hidden.yml', 'release candidate (v2)!.yaml', 'café 日本語.yml'])
    await assert.rejects(assertWorkflowContract(source, { workflowActions, repositorySources: { ...repositorySources, workflows: { ...repositorySources.workflows, [name]: 'jobs:\n  other:\n    runs-on:\n      - self-hosted\n      - baci-cwv-measurement' } } }), /selector/);
  await assert.rejects(assertWorkflowContract(source, { workflowActions, repositorySources: { ...repositorySources, deploy: repositorySources.deploy.replace('filters: .github/filters/deploy.yml', 'filters: .github/filters/other.yml') } }), /deploy filter/);
  await assert.rejects(assertWorkflowContract(source, { workflowActions, repositorySources: { ...repositorySources, deploy: repositorySources.deploy.replace('filters: .github/filters/deploy.yml', '# filters: .github/filters/deploy.yml') } }), /deploy filter/);
  await assert.rejects(assertWorkflowContract(source, { workflowActions, repositorySources: { ...repositorySources, deployFilter: repositorySources.deployFilter.replace("  - 'infra/cwv-runner/**'\n", '') } }), /deploy filter/);
  await assert.rejects(assertWorkflowContract(source, { workflowActions, repositorySources: { ...repositorySources, deployFilter: repositorySources.deployFilter.replace("cwv_runner:\n  - 'infra/cwv-runner/**'", "cwv_runner:\n  - 'infra/cwv-runner/**'\n  - 'infra/cwv-runner/**'") } }), /deploy filter/);
  await assert.rejects(assertWorkflowContract(source, { workflowActions, repositorySources: { ...repositorySources, deployFilter: repositorySources.deployFilter.replace("migrations:\n", "migrations:\n  - 'infra/cwv-runner/**'\n") } }), /deploy filter/);
});

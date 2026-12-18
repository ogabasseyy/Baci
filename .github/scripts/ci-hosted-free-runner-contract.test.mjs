import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { describe } from 'node:test';
import YAML from 'yaml';
import { privateRunnerRoute } from './ci-private-runner-contract-utils.mjs';
import { scriptText } from './ci-step-script-text.mjs';

const workflow = YAML.parse(await readFile('.github/workflows/ci.yml', 'utf8'));
const PRIVATE = ['self-hosted', 'Linux', 'X64', 'baci-private-ci'];

const MOVED_BY_NEEDS = ['cwv-runner-contracts', 'quality-db-replay', 'quality-disposable-sql', 'quality-misc', 'mobile-quality'];
const MOVED_INLINE = ['changes', 'silent-revert-guard', 'quality'];
// Every job that can run on the general private runner (moved by this change or routed there before it).
const PRIVATE_JOBS = [...MOVED_BY_NEEDS, ...MOVED_INLINE, 'quality-lint', 'quality-typecheck', 'quality-test', 'quality-test-web', 'build'];

function values({ privateRepo = true, enabled = 'true', event = 'pull_request', head = 'owner/repo' } = {}) {
  return {
    'github.event.repository.private': privateRepo,
    'vars.BACI_PRIVATE_CI_ENABLED': enabled,
    'github.event_name': event,
    'github.event.pull_request.head.repo.full_name': head,
    'github.repository': 'owner/repo',
  };
}
const route = (job, overrides) => privateRunnerRoute(workflow, job, values(overrides));
const untrusted = [{ privateRepo: false }, { privateRepo: null }, { enabled: '' }, { enabled: 'false' }, { head: 'other/fork' }, { head: '' }, { event: 'merge_group' }, { event: 'pull_request_target' }, { event: 'issue_comment' }];

test('every job a required check depends on can run on the private runner for trusted events', () => {
  for (const job of [...MOVED_BY_NEEDS, ...MOVED_INLINE]) {
    assert.deepEqual(route(job), PRIVATE, job);
    for (const event of ['push', 'workflow_dispatch']) {
      assert.deepEqual(route(job, { event, head: '' }), PRIVATE, `${job} ${event}`);
    }
  }
});

test('forks, untrusted events and a disabled switch stay on GitHub-hosted runners', () => {
  for (const job of [...MOVED_BY_NEEDS, ...MOVED_INLINE]) {
    for (const override of untrusted) {
      assert.equal(route(job, override), 'ubuntu-24.04', `${job} ${JSON.stringify(override)}`);
    }
  }
});

test('the inline trust predicates match the private_ci_trusted output token for token', () => {
  // silent-revert-guard and the Quality Gate aggregate cannot need `changes`, so they spell the predicate out.
  const normalize = (text) => text.replace(/\$\{\{|\}\}/g, '').replace(/\s+/g, ' ').trim();
  const trusted = normalize(workflow.jobs.changes.outputs.private_ci_trusted);
  for (const job of MOVED_INLINE) {
    assert.ok(normalize(workflow.jobs[job]['runs-on']).includes(trusted), `${job} must spell the same trust predicate as changes.outputs.private_ci_trusted`);
  }
});

test('Disposable SQL never publishes a fixed host port, so concurrent jobs on one server cannot collide', () => {
  const job = workflow.jobs['quality-disposable-sql'];
  assert.deepEqual(job.services.postgres.ports, [5432], 'let Docker assign the host port');
  const users = job.steps.filter((step) => step.env?.PGHOST === 'localhost');
  assert.ok(users.length >= 3);
  for (const step of users) {
    assert.equal(step.env.PGPORT, "${{ job.services.postgres.ports['5432'] }}", step.name);
  }
});

test('the changes job holds the capability gate, so it stays unconditional with a pinned trust predicate', () => {
  // The base-owned capability-gate contract (capability_gate_contract_ci_checks.py) fails the PR otherwise.
  const job = workflow.jobs.changes;
  assert.deepEqual(route('changes'), PRIVATE);
  for (const key of ['if', 'needs', 'continue-on-error', 'container', 'uses', 'env']) {
    assert.equal(Object.hasOwn(job, key), false, `changes must not set ${key}`);
  }
  assert.ok(job.steps.some((step) => step.uses === './.github/actions/capability-gate'));
  assert.match(job.outputs.private_ci_trusted, /github\.event\.repository\.private/);
});

test('no job on the general private runner references repository secrets', () => {
  // These jobs execute branch code on a persistent host. The deploy-runner quiz job is the only job allowed to hold
  // secrets (it has its own test below); a workflow-level env would reach every job, so it is checked too.
  for (const job of ['changes', ...PRIVATE_JOBS]) {
    assert.ok(workflow.jobs[job], `${job} must exist`);
    assert.doesNotMatch(JSON.stringify(workflow.jobs[job]), /\bsecrets\./, job);
  }
  assert.doesNotMatch(JSON.stringify(workflow.env ?? {}), /\bsecrets\./, 'workflow-level env');
});

test('the Supabase service-role step lives only in a main-push job on the deploy runner', () => {
  const holders = Object.entries(workflow.jobs).filter(([, job]) => JSON.stringify(job).includes('secrets.SUPABASE_SERVICE_ROLE_KEY'));
  assert.deepEqual(holders.map(([name]) => name), ['quality-quiz-approval']);
  const job = workflow.jobs['quality-quiz-approval'];
  assert.match(job.if, /github\.ref == 'refs\/heads\/main'/);
  assert.ok(workflow.jobs.quality.needs.includes('quality-quiz-approval'));
  assert.deepEqual(route('quality-quiz-approval', { event: 'push', head: '' }), ['self-hosted', 'Linux', 'X64', 'baci-deploy']);
  // The same kill switch as every private route: public repo, switch off, or any other event stays hosted.
  for (const override of [{ event: 'push', privateRepo: false }, { event: 'push', privateRepo: null }, { event: 'push', enabled: '' }, { event: 'push', enabled: 'false' }, { event: 'merge_group' }, { event: 'pull_request' }, { event: 'workflow_dispatch' }]) {
    assert.equal(route('quality-quiz-approval', override), 'ubuntu-24.04', JSON.stringify(override));
  }
});

// The shared PostgreSQL installer runs sudo and apt-get itself, so calling it counts as privileged too.
const PRIVILEGED_COMMAND = /\b(sudo|apt-get)\b|install-postgresql-hosted\.sh/;
const HOSTED_GUARD = /^(\s*)if \[ "\$RUNNER_ENVIRONMENT" = 'github-hosted' \]; then\s*$/;

function privilegedLinesOutsideHostedGuard(step) {
  if (typeof step.run !== 'string') return [];
  if (typeof step.if === 'string' && step.if.includes("runner.environment == 'github-hosted'")) return [];
  const lines = scriptText(step).split('\n');
  const guarded = new Set();
  lines.forEach((line, index) => {
    const match = HOSTED_GUARD.exec(line);
    if (!match) return;
    const end = lines.findIndex((candidate, at) => at > index && candidate === `${match[1]}fi`);
    assert.ok(end > index, `hosted guard in "${step.name}" must be closed by a matching fi`);
    for (let at = index + 1; at < end; at += 1) guarded.add(at);
  });
  return lines.filter((line, index) => PRIVILEGED_COMMAND.test(line) && !/^\s*#/.test(line) && !guarded.has(index)).map((line) => line.trim());
}

test('privileged installs run only on GitHub-hosted runners; the self-hosted runner user has no sudo', () => {
  const offenders = [];
  for (const name of PRIVATE_JOBS) {
    for (const step of workflow.jobs[name].steps ?? []) {
      for (const line of privilegedLinesOutsideHostedGuard(step)) offenders.push(`${name} / ${step.name ?? step.uses}: ${line}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('every job that calls the shared PostgreSQL installer is covered by the hosted-guard test', () => {
  // Which steps may call it is pinned in ci-hosted-postgresql-contract.test.mjs; a caller outside PRIVATE_JOBS would escape the check above.
  // A step may call it in its own command or through the script it runs (DB Replay).
  const callsInstaller = (step) => typeof step.run === 'string' && (step.run.includes('install-postgresql-hosted.sh') || scriptText(step).includes('install-postgresql-hosted.sh'));
  for (const [name, job] of Object.entries(workflow.jobs)) {
    if ((job.steps ?? []).some(callsInstaller)) assert.ok(PRIVATE_JOBS.includes(name), `${name} calls the PostgreSQL installer, so it must be covered by the hosted-guard test`);
  }
});

test('the private runner keeps a persistent pnpm store and skips the GitHub cache download', async () => {
  const action = YAML.parse(await readFile('.github/actions/pnpm-install-cached/action.yml', 'utf8'));
  const steps = action.runs.steps;
  const select = steps.find((step) => step.id === 'pnpm-store');
  const restore = steps.find((step) => step.id === 'pnpm-store-cache');
  const configure = steps.find((step) => step.name === 'Configure pnpm store directory');
  assert.match(select.env.PERSISTENT_RUNNER, /runner\.environment == 'self-hosted' && contains\(fromJSON\('\["contabo-baci-ci","contabo-baci-ci-2"\]'\), runner\.name\)/);
  assert.equal(select.env.TOOL_CACHE, '${{ runner.tool_cache }}');
  assert.equal(restore.if, "steps.pnpm-store.outputs.persistent != 'true'");
  assert.equal(configure.env.STORE_DIR, '${{ steps.pnpm-store.outputs.dir }}');
  assert.ok(steps.indexOf(select) < steps.indexOf(restore));
  const prune = steps.find((step) => step.name === 'Prune an oversized persistent pnpm store');
  assert.equal(prune.if, "steps.pnpm-store.outputs.persistent == 'true'");
  // The prune names the measured store explicitly and is housekeeping only: a failure warns instead of failing the job.
  assert.match(prune.run, /pnpm store prune --store-dir "\$STORE_DIR" \|\| echo "::warning::/);
  // Measuring the store is housekeeping too: an unreadable size skips the check instead of failing the job.
  assert.match(prune.run, /could not measure the pnpm store/);
  assert.ok(steps.indexOf(configure) < steps.indexOf(prune) && steps.indexOf(prune) < steps.findIndex((step) => step.name === 'Install Dependencies'));
  const run = (persistent, storeDir, runnerName = 'contabo-baci-ci') => {
    const out = spawnSync('bash', ['-c', `${select.run}\ncat "$GITHUB_OUTPUT"`], {
      encoding: 'utf8',
      env: { ...process.env, PERSISTENT_RUNNER: persistent, STORE_DIR: storeDir, RUNNER_NAME: runnerName, TOOL_CACHE: tmpdir(), GITHUB_OUTPUT: join(tmpdir(), `out-${process.pid}-${persistent}-${runnerName}-${storeDir.replace(/\W/g, '_')}`) },
    });
    return out.stdout;
  };
  assert.equal(run('true', '.pnpm-store'), `persistent=true\ndir=${tmpdir()}/pnpm-store-contabo-baci-ci\n`);
  // Each runner gets its own store directory, so two runners can never share or prune one store.
  assert.equal(run('true', '.pnpm-store', 'contabo-baci-ci-2'), `persistent=true\ndir=${tmpdir()}/pnpm-store-contabo-baci-ci-2\n`);
  assert.equal(run('false', '.pnpm-store'), 'persistent=false\ndir=.pnpm-store\n');
  assert.equal(run('true', '/custom/store'), 'persistent=false\ndir=/custom/store\n');
  const noName = spawnSync('bash', ['-c', select.run], {
    encoding: 'utf8',
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'RUNNER_NAME')), PERSISTENT_RUNNER: 'true', STORE_DIR: '.pnpm-store', TOOL_CACHE: tmpdir(), GITHUB_OUTPUT: join(tmpdir(), `out-${process.pid}-no-name`) },
  });
  assert.notEqual(noName.status, 0, 'a persistent store without a runner name must fail instead of sharing one directory');
  // A missing, empty or relative tool cache must fail closed: not a store at the filesystem root, not one in the checkout.
  const scratchCwd = mkdtempSync(join(tmpdir(), 'store-select-cwd-'));
  try {
    for (const toolCache of ['', 'relative/tool']) {
      const bad = spawnSync('bash', ['-c', select.run], {
        cwd: scratchCwd,
        encoding: 'utf8',
        env: { ...process.env, PERSISTENT_RUNNER: 'true', STORE_DIR: '.pnpm-store', RUNNER_NAME: 'contabo-baci-ci', TOOL_CACHE: toolCache, GITHUB_OUTPUT: join(scratchCwd, 'out') },
      });
      assert.notEqual(bad.status, 0, `tool cache "${toolCache}" must be refused`);
      assert.match(bad.stdout + bad.stderr, /runner tool cache must be an absolute path/, `tool cache "${toolCache}" needs the explicit refusal message`);
    }
  } finally {
    rmSync(scratchCwd, { recursive: true, force: true });
  }
  // A persistent store inside the checkout would be wiped by `git clean`; the step must refuse it.
  const inside = spawnSync('bash', ['-c', select.run], {
    encoding: 'utf8',
    env: { ...process.env, PERSISTENT_RUNNER: 'true', STORE_DIR: '.pnpm-store', RUNNER_NAME: 'contabo-baci-ci', GITHUB_WORKSPACE: join(tmpdir(), 'ws'), TOOL_CACHE: join(tmpdir(), 'ws', 'tool'), GITHUB_OUTPUT: join(tmpdir(), `out-${process.pid}-inside`) },
  });
  assert.notEqual(inside.status, 0);
  assert.match(inside.stdout + inside.stderr, /outside the workspace/);
});

describe('bugfix: shared-host SQL tests must not share fixed /tmp files', () => {
  const script = readFileSync('supabase/tests/run-order-refund-claim-manual-concurrency-test.sh', 'utf8');

  test('the refund concurrency test has no fixed /tmp marker or log names', () => {
    // Two runner processes on one host can run this script at the same moment. With fixed names, one run deletes the
    // other run's lock-ready marker or truncates the log that its statement-timeout assertion reads.
    assert.doesNotMatch(script, /\/tmp\/order-refund-claim-race/);
  });

  test('every run gets its own scratch directory for the marker and the logs, and removes it on exit', () => {
    const setup = script.split('\n').filter((line) => /^(scratch_dir|HOLD_MARKER|SESSION_A_LOG|CLAIM_LOG)=/.test(line));
    assert.equal(setup.length, 4, 'scratch_dir, HOLD_MARKER, SESSION_A_LOG and CLAIM_LOG must each be one assignment line');
    const probe = `set -euo pipefail\n${setup.join('\n')}\nprintf '%s\\n%s\\n%s\\n%s\\n' "$scratch_dir" "$HOLD_MARKER" "$SESSION_A_LOG" "$CLAIM_LOG"`;
    const runs = [1, 2].map(() => {
      const result = spawnSync('bash', ['-c', probe], { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim().split('\n');
    });
    try {
      assert.notEqual(runs[0][0], runs[1][0], 'two runs must not share a scratch directory');
      for (const [dir, ...files] of runs) {
        assert.ok(existsSync(dir), `${dir} must exist after setup`);
        for (const file of files) assert.ok(file.startsWith(`${dir}/`), `${file} must live inside ${dir}`);
      }
    } finally {
      for (const [dir] of runs) rmSync(dir, { recursive: true, force: true });
    }
    // The cleanup function also runs mid-script in full mode, so only the exit trap may remove the directory.
    assert.match(script, /^trap 'cleanup; rm -rf "\$scratch_dir"' EXIT$/m);
  });
});

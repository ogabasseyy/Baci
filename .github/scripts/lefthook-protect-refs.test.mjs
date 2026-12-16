import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const scriptPath = join(repoRoot, 'ci_scripts/pre-push-protect-refs.sh');
const lefthookPath = join(repoRoot, 'lefthook.yml');

const ZERO_SHA = '0'.repeat(40);
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);

const emptyGlobalConfig = join(
  mkdtempSync(join(tmpdir(), 'protect-refs-gitconfig-')),
  'gitconfig'
);
writeFileSync(emptyGlobalConfig, '');
const gitEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: emptyGlobalConfig,
  GIT_CONFIG_NOSYSTEM: '1',
};

function makeRepo(defaultBranch = 'main') {
  const dir = mkdtempSync(join(tmpdir(), 'protect-refs-'));
  const git = (...args) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: gitEnv }).trim();
  git('init', '-q', '-b', defaultBranch);
  writeFileSync(join(dir, 'README.md'), 'seed\n');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'add', '.');
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-q',
    '-m',
    'seed'
  );
  const head = git('rev-parse', 'HEAD');
  git('update-ref', `refs/remotes/origin/${defaultBranch}`, head);
  git('symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/${defaultBranch}`);
  return dir;
}

function runGuard(cwd, stdinText, remote = 'origin') {
  return spawnSync('sh', [scriptPath, remote], {
    cwd,
    encoding: 'utf8',
    env: gitEnv,
    input: stdinText,
    timeout: 10_000,
  });
}

test('lefthook.yml wires protect-refs under pre-push with use_stdin: true', () => {
  const content = readFileSync(lefthookPath, 'utf8');
  assert.match(
    content,
    /protect-refs:\s*\n\s*use_stdin:\s*true\s*\n\s*run:\s*sh ci_scripts\/pre-push-protect-refs\.sh/
  );
});

test('blocks direct pushes, cross-ref pushes, and deletions targeting refs/heads/main and master', (t) => {
  const dir = makeRepo('main');
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  for (const line of [
    `refs/heads/main ${SHA_A} refs/heads/main ${SHA_B}\n`,
    `refs/heads/feature ${SHA_A} refs/heads/main ${SHA_B}\n`,
    `(delete) ${ZERO_SHA} refs/heads/main ${SHA_B}\n`,
    `refs/heads/master ${SHA_A} refs/heads/master ${SHA_B}\n`,
  ]) {
    const res = runGuard(dir, line);
    assert.equal(res.status, 1, `expected failure for: ${line}`);
    assert.match(res.stderr, /blocked locally/);
  }
});

test('blocks pushes to a custom remote default branch resolved via refs/remotes/<remote>/HEAD', (t) => {
  const dir = makeRepo('trunk');
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const res = runGuard(dir, `refs/heads/feature ${SHA_A} refs/heads/trunk ${SHA_B}\n`);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /refs\/heads\/trunk/);
});

test('allows feature branch pushes, branch deletions, and ops/gigl-promote-record pushes', (t) => {
  const dir = makeRepo('main');
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const input = [
    `refs/heads/feat/x ${SHA_A} refs/heads/feat/x ${ZERO_SHA}`,
    `(delete) ${ZERO_SHA} refs/heads/feat/old ${SHA_B}`,
    `refs/heads/ops/gigl-promote-record ${SHA_A} refs/heads/ops/gigl-promote-record ${SHA_B}`,
  ].join('\n') + '\n';

  const res = runGuard(dir, input);
  assert.equal(res.status, 0, res.stderr);
});

test('allows creating immutable rollout tags, but blocks updating or deleting them', (t) => {
  const dir = makeRepo('main');
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const createInput = [
    `refs/tags/ogabassey-rollout-claim/run-1 ${SHA_A} refs/tags/ogabassey-rollout-claim/run-1 ${ZERO_SHA}`,
    `refs/tags/ogabassey-rollout-progress/wave1/step2 ${SHA_A} refs/tags/ogabassey-rollout-progress/wave1/step2 ${ZERO_SHA}`,
    `refs/tags/ogabassey-semantic-admission/v1 ${SHA_A} refs/tags/ogabassey-semantic-admission/v1 ${ZERO_SHA}`,
  ].join('\n') + '\n';
  const createRes = runGuard(dir, createInput);
  assert.equal(createRes.status, 0, createRes.stderr);

  for (const blockedLine of [
    `refs/tags/ogabassey-rollout-claim/run-1 ${SHA_A} refs/tags/ogabassey-rollout-claim/run-1 ${SHA_B}\n`,
    `(delete) ${ZERO_SHA} refs/tags/ogabassey-rollout-progress/wave1/step2 ${SHA_B}\n`,
    `(delete) ${ZERO_SHA} refs/tags/ogabassey-semantic-admission/v1 ${SHA_B}\n`,
  ]) {
    const res = runGuard(dir, blockedLine);
    assert.equal(res.status, 1, `expected failure for: ${blockedLine}`);
    assert.match(res.stderr, /immutable protected tag/);
  }
});

test('fails closed on malformed pre-push ref input', (t) => {
  const dir = makeRepo('main');
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const res = runGuard(dir, 'refs/heads/feat/x only-two-fields\n');
  assert.equal(res.status, 1);
  assert.match(res.stderr, /malformed pre-push ref line/i);
});

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';
import { findSilentReverts, parseRawDiff } from './detect-silent-reverts.mjs';

const zero = '0000000000000000000000000000000000000000';
const oldBlob = '1111111111111111111111111111111111111111';
const newBlob = '2222222222222222222222222222222222222222';
const otherBlob = '3333333333333333333333333333333333333333';

describe('parseRawDiff', () => {
  it('splits renames into delete and add entries', () => {
    const entries = parseRawDiff(
      `:100644 100644 ${oldBlob} ${newBlob} R100\told.ts\tnew.ts\n`
    );

    assert.deepEqual(entries, [
      { kind: 'D', newBlob: zero, oldBlob, path: 'old.ts' },
      { kind: 'A', newBlob, oldBlob: zero, path: 'new.ts' },
    ]);
  });
});

describe('findSilentReverts', () => {
  it('flags a pull request that restores a recent commit to its previous blob', () => {
    const findings = findSilentReverts({
      pullRequestEntries: [
        { kind: 'M', newBlob: oldBlob, oldBlob: newBlob, path: 'src/file.ts' },
      ],
      recentCommits: [
        {
          entries: [{ kind: 'M', newBlob, oldBlob, path: 'src/file.ts' }],
          sha: 'abcdef1234567890',
          subject: 'feat: important change (#100)',
        },
      ],
    });

    assert.deepEqual(findings, [
      {
        commit: 'abcdef1234567890',
        commitSubject: 'feat: important change (#100)',
        kind: 'restores previous blob',
        path: 'src/file.ts',
      },
    ]);
  });

  it('flags deletion of a recently added file', () => {
    const findings = findSilentReverts({
      pullRequestEntries: [
        { kind: 'D', newBlob: zero, oldBlob: newBlob, path: 'src/new-file.ts' },
      ],
      recentCommits: [
        {
          entries: [
            { kind: 'A', newBlob, oldBlob: zero, path: 'src/new-file.ts' },
          ],
          sha: 'abcdef1234567890',
          subject: 'feat: add file (#101)',
        },
      ],
    });

    assert.equal(findings.length, 1);
    assert.equal(findings[0].kind, 'deletes recently added file');
  });

  it('does not flag unrelated edits', () => {
    const findings = findSilentReverts({
      pullRequestEntries: [
        {
          kind: 'M',
          newBlob: otherBlob,
          oldBlob: newBlob,
          path: 'src/file.ts',
        },
      ],
      recentCommits: [
        {
          entries: [{ kind: 'M', newBlob, oldBlob, path: 'src/file.ts' }],
          sha: 'abcdef1234567890',
          subject: 'feat: important change (#100)',
        },
      ],
    });

    assert.deepEqual(findings, []);
  });
});

it('uses the full checkout for the private-repository revert guard', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/ci.yml', import.meta.url),
    'utf8'
  );
  const guard =
    workflow
      .split('    name: Silent Revert Guard')[1]
      ?.split('\n  quality:')[0] ?? '';
  assert.match(guard, /fetch-depth: 0/);
  assert.match(guard, /persist-credentials: false/);
  assert.match(guard, /BASE_SHA:.*pull_request.base.sha/);
  assert.doesNotMatch(guard, /git fetch/);
});

it('still catches a reverted rename when historical blobs are unavailable offline', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'revert-guard-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'source');
  const runner = join(root, 'runner');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  git(root, 'init', '-q', source);
  git(source, 'config', 'uploadpack.allowFilter', 'true');
  const commit = (subject) => {
    git(source, 'add', '-A');
    git(source, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-qm', subject);
    return git(source, 'rev-parse', 'HEAD');
  };
  const original = 'original line\n'.repeat(50);
  writeFileSync(join(source, 'before'), original);
  commit('original');
  git(source, 'mv', 'before', 'after');
  writeFileSync(join(source, 'after'), original + 'addition\n');
  const base = commit('rename with edits');
  git(source, 'mv', 'after', 'before');
  writeFileSync(join(source, 'before'), original);
  const head = commit('undo both changes');
  git(root, 'clone', '--no-checkout', '--filter=blob:none', pathToFileURL(source).href, runner);
  git(runner, 'remote', 'set-url', 'origin', pathToFileURL(join(root, 'offline')).href);
  assert.match(git(runner, 'rev-list', '--objects', '--missing=print', 'HEAD'), /^\?/m);
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./detect-silent-reverts.mjs', import.meta.url))], {
    cwd: runner, encoding: 'utf8',
    env: { ...process.env, BASE_SHA: base, HEAD_SHA: head, SILENT_REVERT_LOOKBACK: '2', ALLOW_SILENT_REVERT: 'false' },
  });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /2 direct recent-commit revert/, result.stderr);
  assert.match(result.stdout, /file=before::/);
  assert.match(result.stdout, /file=after::/);
  assert.match(result.stdout, /rename with edits/);
});

it('sets up Node 24 before any node invocation in silent-revert-guard and scales private runner timeouts', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/ci.yml', import.meta.url),
    'utf8'
  );
  const guard =
    workflow
      .split('    name: Silent Revert Guard')[1]
      ?.split('\n  quality:')[0] ?? '';

  const steps = guard.split('\n      - ').slice(1);
  const setupNodeStepIndex = steps.findIndex(
    (step) =>
      /uses:\s+actions\/setup-node@[0-9a-f]{40}/.test(step) &&
      /node-version:\s*['"]24['"]/.test(step)
  );
  assert.ok(
    setupNodeStepIndex >= 0,
    'silent-revert-guard must configure Node 24'
  );

  const nodeCommandStepIndices = steps
    .map((step, index) => (/\bnode\s+/.test(step) ? index : -1))
    .filter((index) => index >= 0);
  assert.equal(
    nodeCommandStepIndices.length,
    2,
    'silent-revert-guard must invoke node in both verification and detection steps'
  );
  for (const stepIndex of nodeCommandStepIndices) {
    assert.ok(
      setupNodeStepIndex < stepIndex,
      'actions/setup-node must precede every node command step in silent-revert-guard'
    );
  }

  const prodTypecheck =
    workflow
      .split('  quality-typecheck-build:')[1]
      ?.split('\n  quality-test:')[0] ?? '';
  assert.match(
    prodTypecheck,
    /timeout-minutes: \$\{\{ needs\.changes\.outputs\.private_ci_trusted == 'true' && 45 \|\| 30 \}\}/
  );
  assert.match(
    prodTypecheck,
    /timeout-minutes: \$\{\{ needs\.changes\.outputs\.private_ci_trusted == 'true' && 30 \|\| 15 \}\}/
  );

  const misc =
    workflow
      .split('  quality-misc:')[1]
      ?.split('\n  quality-quiz-approval:')[0] ?? '';
  assert.match(
    misc,
    /timeout-minutes: \$\{\{ needs\.changes\.outputs\.private_ci_trusted == 'true' && 30 \|\| 15 \}\}/
  );
});

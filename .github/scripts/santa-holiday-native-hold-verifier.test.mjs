import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import YAML from 'yaml';

const workflowPath = new URL('../workflows/santa-holiday-native-hold.yml', import.meta.url);
const subject = 'feat(storefront): ship Santa holiday banners [santa-holiday-native-hold]';
const merge = 'a'.repeat(40);
const head = 'b'.repeat(40);
const base = 'c'.repeat(40);
const tree = 'd'.repeat(40);
const mainRef = 'refs/heads/main';
const endpoint = 'repos/test/storefront/pulls/4682';
const gitEndpoint = 'repos/test/storefront/git/commits/';
const gitRequests = [`git:${merge}`, `git:${head}`];
const approved = `4682:${head}:${base}`;
const commitObjects = {
  [merge]: { sha: merge, parents: [{ sha: base }], tree: { sha: tree } },
  [head]: { sha: head, parents: [{ sha: 'e'.repeat(40) }], tree: { sha: tree } },
};
const mobileRoute = { filename: 'apps/mobile-storefront/app/santa.tsx', status: 'added' };
const sharedPackage = {
  filename: 'packages/shared/package.json',
  status: 'modified',
  additions: 1,
  deletions: 0,
  patch: [
    '@@ -28,6 +28,7 @@',
    '     "./lib/product-image-alt": "./src/lib/product-image-alt.ts",',
    '     "./lib/product-inventory": "./src/lib/product-inventory.ts",',
    '     "./lib/product-selection-required": "./src/lib/product-selection-required.ts",',
    '+    "./lib/santa-holiday": "./src/lib/santa-holiday.ts",',
    '     "./lib/string-values": "./src/lib/string-values.ts",',
    '     "./piggyvest": "./src/piggyvest/index.ts",',
    '     "./schemas": "./src/schemas/index.ts",',
  ].join('\n'),
};

function loadWorkflow() {
  assert.ok(existsSync(workflowPath), 'The reusable native hold verifier must exist');
  return YAML.parse(readFileSync(workflowPath, 'utf8'));
}

function push(message = subject, overrides = {}) {
  const commit = { id: merge, message };
  return {
    ref: mainRef,
    before: base,
    after: merge,
    created: false,
    deleted: false,
    forced: false,
    head_commit: commit,
    commits: [commit],
    ...overrides,
  };
}

function pull(changedFiles = 1, overrides = {}) {
  return {
    number: 4682,
    merged: true,
    merge_commit_sha: merge,
    head: { sha: head },
    // GitHub can show a later base SHA after merging. Only push.before pins it.
    base: { ref: 'main', sha: 'd'.repeat(40) },
    changed_files: changedFiles,
    ...overrides,
  };
}

const stubGh = `timeout() {
  [[ "$1" == 10s || "$1" == 25s ]] || return 95
  shift
  "$@"
}
sleep() { [[ "$1" == 2 ]] || return 96; }
gh() {
  [[ "$GH_TOKEN" == test-token ]] || return 97
  if [[ "$*" == "api ${endpoint}" ]]; then
    printf 'pull\\n' >> "$MOCK_CALLS"
    local index
    index="$(wc -l < "$MOCK_CALLS" | tr -d ' ')"
    jq -ce --argjson index "$index" '.[$index - 1] | select(. != "error")' "$MOCK_PULLS"
  elif [[ "$#" == 2 && "$1" == api && "$2" == "${gitEndpoint}"* ]]; then
    local sha
    sha="$(basename "$2")"
    printf 'git:%s\\n' "$sha" >> "$MOCK_CALLS"
    jq -ce --arg sha "$sha" '.[$sha] | select(. != "error" and . != null)' "$MOCK_COMMITS"
  elif [[ "$*" == "api --paginate --slurp ${endpoint}/files?per_page=100" ]]; then
    printf 'files\\n' >> "$MOCK_CALLS"
    jq -ce 'select(. != "error")' "$MOCK_FILES" || return
    if [[ -n "$MOCK_EXTRA_FILES_DOCUMENT" ]]; then
      printf '%s\\n' "$MOCK_EXTRA_FILES_DOCUMENT"
    fi
  else
    return 98
  fi
}`;

function verify({
  event = push(),
  approval = approved,
  environment = {},
  commits = commitObjects,
  files = [[mobileRoute]],
  pulls = [pull()],
} = {}) {
  const [step] = loadWorkflow().jobs.verify.steps;
  const directory = mkdtempSync(join(tmpdir(), 'santa-holiday-native-hold-'));
  try {
    const calls = join(directory, 'calls');
    const eventPath = join(directory, 'event.json');
    const commitsPath = join(directory, 'commits.json');
    const filesPath = join(directory, 'files.json');
    const pullsPath = join(directory, 'pulls.json');
    writeFileSync(calls, '');
    writeFileSync(eventPath, JSON.stringify(event));
    writeFileSync(commitsPath, JSON.stringify(commits));
    writeFileSync(filesPath, JSON.stringify(files));
    writeFileSync(pullsPath, JSON.stringify(Array.from({ length: 3 }, (_, i) => pulls[i] ?? pulls.at(-1))));
    const run = spawnSync('bash', ['-c', `${stubGh}\n${step.run}`], {
      encoding: 'utf8',
      timeout: 10_000,
      env: {
        PATH: process.env.PATH,
        GH_TOKEN: 'test-token',
        GITHUB_REPOSITORY: 'test/storefront',
        GITHUB_EVENT_NAME: 'push',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REF: mainRef,
        GITHUB_SHA: merge,
        SANTA_HOLIDAY_NATIVE_HOLD_APPROVAL: approval,
        MOCK_CALLS: calls,
        MOCK_COMMITS: commitsPath,
        MOCK_FILES: filesPath,
        MOCK_EXTRA_FILES_DOCUMENT: '',
        MOCK_PULLS: pullsPath,
        ...environment,
      },
    });
    assert.ifError(run.error);
    return {
      status: run.status,
      output: run.stdout + run.stderr,
      calls: readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('native hold verifier is callable without checking out or executing PR code', () => {
  const workflow = loadWorkflow();
  assert.deepEqual(workflow.on, { workflow_call: null });
  assert.deepEqual(workflow.jobs.verify.permissions, {
    contents: 'read',
    'pull-requests': 'read',
  });
  assert.equal(workflow.jobs.verify['runs-on'], 'ubuntu-24.04');
  assert.equal(workflow.jobs.verify.steps.length, 1);
  assert.ok(workflow.jobs.verify.steps[0].run);
  assert.equal(workflow.jobs.verify.steps[0].uses, undefined);
});

test('verifies the exact reviewed squash and permitted shared export', () => {
  const result = verify({
    event: push(`${subject}\n\nReviewed merge body`),
    files: [[mobileRoute, sharedPackage]],
    pulls: [pull(2)],
  });
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(result.calls, ['pull', ...gitRequests, 'files']);
});

test('verifies the sole pushed commit when GitHub omits a head commit', () => {
  for (const head_commit of [null, undefined]) {
    const event = push(`${subject}\n\nReviewed merge body`, { head_commit });
    const result = verify({ event });
    assert.equal(result.status, 0, result.output);
    assert.deepEqual(result.calls, ['pull', ...gitRequests, 'files']);
  }
});

test('rejects missing, zero, wrong-PR, and wrong-base approvals before any API calls', () => {
  for (const approval of ['', `4665:${head}:${base}`, `4682:${'0'.repeat(40)}:${base}`, `4682:${head}:${merge}`]) {
    const result = verify({ approval });
    assert.equal(result.status, 1, result.output);
    assert.deepEqual(result.calls, []);
  }
});

test('rejects a non-main, forced, multi-commit, or wrong-subject event', () => {
  for (const event of [
    push(subject, { ref: 'refs/heads/other' }),
    push(subject, { before: merge }),
    push(subject, { after: base }),
    push(subject, { forced: true }),
    push(subject, { commits: [{ id: merge, message: subject }, { id: head, message: 'extra' }] }),
    push(subject, { head_commit: null, commits: [{ id: head, message: subject }] }),
    push(subject.toUpperCase(), { head_commit: null }),
    push(subject, { head_commit: {} }),
    push(subject, { head_commit: false }),
    push(subject, { head_commit: { id: head, message: subject } }),
    push(subject, { head_commit: { id: merge, message: `${subject}\nConflicting body` } }),
    push(subject, { commits: [{ id: merge, message: 'different' }] }),
    push(subject.toUpperCase()),
    push(`${subject} extra`),
    push(`Unrelated subject\n\n${subject}`),
  ]) {
    const result = verify({ event });
    assert.equal(result.status, 1, result.output);
    assert.deepEqual(result.calls, []);
  }
  for (const environment of [{ GITHUB_EVENT_NAME: 'workflow_dispatch' }, { GITHUB_REF: 'refs/tags/v1' }]) {
    const result = verify({ environment });
    assert.equal(result.status, 1, result.output);
    assert.deepEqual(result.calls, []);
  }
});

test('waits for GitHub to return the exact merged pull request within the retry budget', () => {
  const result = verify({ pulls: ['error', pull(1, { merged: false }), pull()] });
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(result.calls, ['pull', 'pull', 'pull', ...gitRequests, 'files']);
  for (const unverified of [
    'error',
    pull(1, { number: 4665 }),
    pull(1, { merged: false }),
    pull(1, { merge_commit_sha: base }),
    pull(1, { head: { sha: merge } }),
    pull(1, { base: { ref: 'other' } }),
    pull(0),
    pull('1'),
    pull(101),
  ]) {
    const rejected = verify({ pulls: [unverified] });
    assert.equal(rejected.status, 1, rejected.output);
    assert.deepEqual(rejected.calls, ['pull', 'pull', 'pull']);
  }
});

test('rejects a valid merge receipt and permitted files when the squash tree differs', () => {
  const result = verify({
    commits: {
      ...commitObjects,
      [merge]: { ...commitObjects[merge], tree: { sha: 'f'.repeat(40) } },
    },
  });
  assert.equal(result.status, 1, result.output);
  assert.deepEqual(result.calls, ['pull', ...gitRequests]);
});

test('requires exact commit IDs, full tree SHAs, and the agreed sole squash parent', () => {
  const squash = commitObjects[merge];
  const reviewed = commitObjects[head];
  for (const [sha, commit] of [
    [merge, 'error'],
    [merge, { ...squash, sha: head }],
    [merge, { ...squash, parents: [{ sha: head }] }],
    [merge, { ...squash, parents: [{ sha: base }, { sha: head }] }],
    [merge, { ...squash, tree: { sha: '0'.repeat(40) } }],
    [head, 'error'],
    [head, { ...reviewed, sha: merge }],
    [head, { ...reviewed, tree: { sha: 'd'.repeat(39) } }],
    [head, { ...reviewed, tree: { sha: `${tree}\nuntrusted` } }],
  ]) {
    const result = verify({ commits: { ...commitObjects, [sha]: commit } });
    assert.equal(result.status, 1, result.output);
    assert.deepEqual(result.calls, ['pull', ...gitRequests.slice(0, sha === merge ? 1 : 2)]);
  }
});

test('rejects partial, duplicate, renamed, unapproved, and expanded-package file receipts', () => {
  for (const [files, count] of [
    ['error', 1],
    [[[mobileRoute]], 2],
    [[[mobileRoute, mobileRoute]], 2],
    [[[mobileRoute], []], 1],
    [[[{ ...mobileRoute, status: 'renamed', previous_filename: 'apps/mobile-storefront/ios/Ogabassey/Info.plist' }]], 1],
    [[[{ ...mobileRoute, previous_filename: 'apps/mobile-storefront/ios/Ogabassey/Info.plist' }]], 1],
    [[[ { filename: 'pnpm-lock.yaml', status: 'modified' } ]], 1],
    [[[ { filename: 'apps/mobile-storefront/config/storefront-runtime.js', status: 'modified' } ]], 1],
    [[[ { filename: 'apps/mobile-storefront/app/other-route.tsx', status: 'added' } ]], 1],
    [[[{ ...sharedPackage, patch: sharedPackage.patch.replace('lib/santa-holiday', 'lib/other-package') }]], 1],
    [[[{ ...sharedPackage, deletions: 1 }]], 1],
    [[[{ ...sharedPackage, patch: sharedPackage.patch + '\n-    "unrelated": "removed",' }]], 1],
  ]) {
    const result = verify({ files, pulls: [pull(count)] });
    assert.equal(result.status, 1, result.output);
    assert.deepEqual(result.calls, ['pull', ...gitRequests, 'files']);
  }
});

test('consumes one gh-slurped document containing the complete file page', () => {
  const result = verify({
    environment: { MOCK_EXTRA_FILES_DOCUMENT: JSON.stringify([[mobileRoute]]) },
  });
  assert.equal(result.status, 1, result.output);
  assert.deepEqual(result.calls, ['pull', ...gitRequests, 'files']);
});

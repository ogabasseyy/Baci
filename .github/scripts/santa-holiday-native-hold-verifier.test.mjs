import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import YAML from 'yaml';

const workflowPath = new URL('../workflows/santa-holiday-native-hold.yml', import.meta.url);
const workflow = YAML.parse(readFileSync(workflowPath, 'utf8'));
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
const fileRequests = ['pull', ...gitRequests, 'files'];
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
  patch: '@@ -28,0 +29,1 @@\n+    "./lib/santa-holiday": "./src/lib/santa-holiday.ts",',
};

const secondPage = [
  '.github/scripts/admin-native-release-gate-workflow.test.mjs',
  '.github/scripts/vps-build-resource-queue.test.mjs',
].map((filename) => ({ filename, status: 'modified' }));
const [{ run: verifierScript }] = workflow.jobs.verify.steps;
const [, allowlist] = verifierScript.match(/<<'FILES'\n([\s\S]+?)\nFILES\n/);
const firstPage = allowlist.split('\n')
  .filter((filename) => !secondPage.some((file) => file.filename === filename))
  .map((filename) => filename === sharedPackage.filename ? sharedPackage : { filename, status: 'modified' });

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
    const run = spawnSync('bash', ['-c', `${stubGh}\n${verifierScript}`], {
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

function assertVerification(options, status, calls) {
  const result = verify(options);
  assert.equal(result.status, status, result.output);
  assert.deepEqual(result.calls, calls);
}

test('native hold verifier is callable without checking out or executing PR code', () => {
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
  assertVerification({
    event: push(`${subject}\n\nReviewed merge body`),
    files: [[mobileRoute, sharedPackage]],
    pulls: [pull(2)],
  }, 0, fileRequests);
});

test('verifies a full first page and the exact number of remaining allowlisted files', () => {
  assert.equal(firstPage.length, 100);
  assertVerification({ files: [firstPage], pulls: [pull(100)] }, 0, fileRequests);
  assertVerification({ files: [firstPage, secondPage.slice(0, 1)], pulls: [pull(101)] }, 0, fileRequests);
  assertVerification({ files: [firstPage, secondPage], pulls: [pull(102)] }, 0, fileRequests);
});

test('verifies the sole pushed commit when GitHub omits a head commit', () => {
  for (const head_commit of [null, undefined]) {
    const event = push(`${subject}\n\nReviewed merge body`, { head_commit });
    assertVerification({ event }, 0, fileRequests);
  }
});

test('rejects missing, zero, wrong-PR, and wrong-base approvals before any API calls', () => {
  for (const approval of ['', `4665:${head}:${base}`, `4682:${'0'.repeat(40)}:${base}`, `4682:${head}:${merge}`]) {
    assertVerification({ approval }, 1, []);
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
    assertVerification({ event }, 1, []);
  }
  for (const environment of [{ GITHUB_EVENT_NAME: 'workflow_dispatch' }, { GITHUB_REF: 'refs/tags/v1' }]) {
    assertVerification({ environment }, 1, []);
  }
});

test('waits for GitHub to return the exact merged pull request within the retry budget', () => {
  assertVerification({ pulls: ['error', pull(1, { merged: false }), pull()] }, 0, ['pull', 'pull', ...fileRequests]);
  for (const unverified of [
    'error',
    pull(1, { number: 4665 }),
    pull(1, { merged: false }),
    pull(1, { merge_commit_sha: base }),
    pull(1, { head: { sha: merge } }),
    pull(1, { base: { ref: 'other' } }),
    pull(0),
    pull('1'),
    pull(103),
  ]) {
    assertVerification({ pulls: [unverified] }, 1, ['pull', 'pull', 'pull']);
  }
});

test('rejects a valid merge receipt and permitted files when the squash tree differs', () => {
  assertVerification({
    commits: {
      ...commitObjects,
      [merge]: { ...commitObjects[merge], tree: { sha: 'f'.repeat(40) } },
    },
  }, 1, ['pull', ...gitRequests]);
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
    assertVerification({ commits: { ...commitObjects, [sha]: commit } }, 1,
      ['pull', ...gitRequests.slice(0, sha === merge ? 1 : 2)]);
  }
});

test('rejects partial, duplicate, renamed, unapproved, and expanded-package file receipts', () => {
  for (const [files, count] of [
    ['error', 1],
    [[[mobileRoute]], 2],
    [[[mobileRoute, mobileRoute]], 2],
    [[[mobileRoute], []], 1],
    [[firstPage], 102],
    [[firstPage, secondPage.slice(0, 1)], 102],
    [[secondPage, firstPage], 102],
    [[firstPage, secondPage, []], 102],
    [[firstPage, firstPage.slice(0, 2)], 102],
    [[[{ ...mobileRoute, status: 'renamed', previous_filename: 'apps/mobile-storefront/ios/Ogabassey/Info.plist' }]], 1],
    [[[{ ...mobileRoute, previous_filename: 'apps/mobile-storefront/ios/Ogabassey/Info.plist' }]], 1],
    [[[ { filename: 'pnpm-lock.yaml', status: 'modified' } ]], 1],
    [[[ { filename: 'apps/mobile-storefront/config/storefront-runtime.js', status: 'modified' } ]], 1],
    [[[ { filename: 'apps/mobile-storefront/app/other-route.tsx', status: 'added' } ]], 1],
    [[[{ ...sharedPackage, patch: sharedPackage.patch.replace('lib/santa-holiday', 'lib/other-package') }]], 1],
    [[[{ ...sharedPackage, deletions: 1 }]], 1],
    [[[{ ...sharedPackage, patch: sharedPackage.patch + '\n-    "unrelated": "removed",' }]], 1],
  ]) {
    assertVerification({ files, pulls: [pull(count)] }, 1, fileRequests);
  }
});

test('requires one slurped JSON document for the complete file receipts', () => {
  assertVerification({
    environment: { MOCK_EXTRA_FILES_DOCUMENT: JSON.stringify([[mobileRoute]]) },
  }, 1, fileRequests);
});

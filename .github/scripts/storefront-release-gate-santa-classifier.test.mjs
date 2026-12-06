import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import YAML from 'yaml';
import { evaluateExpression } from './review-first-ci/expression.mjs';
import { collectPostCutoverFailures } from './storefront-release-gate.mjs';
import {
  ANDROID_RELEASE,
  IOS_RELEASE,
  repository,
  withFiles,
} from './storefront-release-gate-fixtures.mjs';

const mainRef = 'refs/heads/main';
const sha = 'a'.repeat(40);
const firstParent = 'c'.repeat(40);
const fixturePullRequest = '812';
const reviewedHead = 'e'.repeat(40);
const otaOnlySubject = 'feat(storefront): launch Santa Savings Challenge [storefront-ota-only]';
const santaValidatorId = 'validate-santa-ota-only';
const holidayValidatorId = 'validate-santa-holiday-native-hold';

function releaseExpression(expression, {
  event = 'push',
  ref = mainRef,
  message = otaOnlySubject,
  parent = firstParent,
  head = sha,
  after = sha,
  commits = [sha],
  firstCommitMessage = message,
  result = 'skipped',
  skip = null,
  cancelled = false,
  prNumber = fixturePullRequest,
  approval = prNumber + ':' + reviewedHead,
} = {}) {
  // Flatten the push commit array for the repository's workflow test evaluator.
  return evaluateExpression(
    expression
      .replaceAll('github.event.commits[0].id', 'github.event.first_commit_id')
      .replaceAll('github.event.commits[0].message', 'github.event.first_commit_message')
      .replaceAll('github.event.commits[1]', 'github.event.has_second_commit')
      .replaceAll('cancelled()', 'github.test_cancelled'),
    {
      'github.event_name': event,
      'github.ref': ref,
      'github.sha': sha,
      'github.event.before': parent,
      'github.event.after': after,
      'github.event.head_commit.id': head,
      'github.event.first_commit_id': commits[0],
      'github.event.first_commit_message': firstCommitMessage,
      'github.event.has_second_commit': commits.length > 1 ? true : null,
      'github.event.head_commit.message': message,
      'inputs.testflight_only': false,
      'github.test_cancelled': cancelled,
      [`needs.${holidayValidatorId}.result`]: 'skipped',
      'needs.validate-santa-ota-only.result': result,
      'needs.validate-santa-ota-only.outputs.skip': skip,
      'vars.STOREFRONT_OTA_ONLY_APPROVAL': approval,
    }
  );
}

function releaseGroup(workflow, context) {
  return workflow.concurrency.group.replace(/\$\{\{[\s\S]*?\}\}/g, (expression) =>
    releaseExpression(expression, context)
  );
}

const mockRunner = `timeout() {
  [[ "$1" == 10s || "$1" == 25s ]] || exit 97
  shift
  "$@"
}
sleep() { [[ "$1" == 2 ]] || exit 96; }
gh() {
  printf '.\n' >> "$MOCK_CALLS"
  [[ "$GH_TOKEN" == test-token ]] || exit 95
  if [[ "$*" == "api --paginate --slurp repos/test/storefront/pulls/$MOCK_PR_NUMBER/files?per_page=100" ]]; then
    [[ "$MOCK_FILES_RESPONSE" != error ]] || return 1
    printf '%s\n' "$MOCK_FILES_RESPONSE"
    return
  fi
  [[ "$1" == api && "$2" == "repos/test/storefront/pulls/$MOCK_PR_NUMBER" &&
     "$3" == --jq && "$GH_TOKEN" == test-token ]] || exit 95
  local entry
  entry="$(sed -n "$(wc -l < "$MOCK_CALLS" | tr -d ' ')p" "$MOCK_RESPONSES")"
  [[ "$entry" != error ]] || return 1
  jq -r "$4" <<<"$entry"
}`;

function runClassifier(step, responses, context = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'santa-native-classifier-'));
  const outputPath = join(directory, 'output');
  const callsPath = join(directory, 'calls');
  const responsesPath = join(directory, 'responses');
  try {
    writeFileSync(outputPath, '');
    writeFileSync(callsPath, '');
    const responsesByAttempt = Array.from({ length: 3 }, (_, attempt) => {
      const response = responses[attempt] ?? responses.at(-1);
      return response === 'error' ? response : JSON.stringify(response);
    });
    writeFileSync(responsesPath, responsesByAttempt.join('\n') + '\n');
    const result = spawnSync('bash', ['-e', '-c', mockRunner + '\n' + step.run], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        GITHUB_REPOSITORY: 'test/storefront',
        GITHUB_SHA: sha,
        GITHUB_OUTPUT: outputPath,
        MOCK_CALLS: callsPath,
        MOCK_PR_NUMBER: context.prNumber ?? fixturePullRequest,
        MOCK_FILES_RESPONSE: context.pages === 'error'
          ? 'error' : JSON.stringify(context.pages ?? [[fileAt('apps/mobile-storefront/components/wallet/WalletScreen.tsx')]]),
        MOCK_RESPONSES: responsesPath,
        ...Object.fromEntries(Object.entries(step.env).map(([name, expression]) => [
          name,
          name === 'GH_TOKEN' ? 'test-token' : String(releaseExpression(expression, context) ?? ''),
        ])),
      },
    });
    return {
      status: result.status,
      stderr: result.stderr,
      output: readFileSync(outputPath, 'utf8'),
      calls: readFileSync(callsPath, 'utf8').trim().split('\n').filter(Boolean).length,
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function mergedPr(mergeSha = sha, changedFiles = 1, headSha = reviewedHead) {
  return { merged: true, base: { ref: 'main' }, head: { sha: headSha }, merge_commit_sha: mergeSha, changed_files: changedFiles };
}

const fileAt = (filename, status = 'modified', previous_filename) => ({ filename, status, previous_filename });

for (const [path, platform, jobId, tag] of [
  [IOS_RELEASE, 'ios', 'build-and-submit', 'v42-storefront-ios'],
  [ANDROID_RELEASE, 'android', 'build-and-deploy', 'v42-storefront'],
]) {
  const workflow = YAML.parse(repository.readFile(path));
  const job = workflow.jobs[jobId];
  const validator = workflow.jobs[santaValidatorId];

  test(platform + ' isolates marked pushes and lets only skipped or explicit false classifiers release natively', () => {
    assert.deepEqual(job.needs, [santaValidatorId, holidayValidatorId]);
    assert.ok(validator);
    const groupPrefix = platform + '-storefront-release-';
    for (const context of [
      {},
      { message: otaOnlySubject + '\n\nReviewed release notes' },
      { parent: 'b'.repeat(40) },
      { commits: [sha, null] },
      { message: null, head: null, firstCommitMessage: otaOnlySubject },
    ]) {
      assert.equal(releaseExpression(validator.if, context), true);
      assert.equal(releaseGroup(workflow, context), groupPrefix + sha);
    }
    for (const context of [
      { message: 'Unmarked main push', firstCommitMessage: otaOnlySubject },
      { message: 'Unmarked main push\n\n' + otaOnlySubject },
      { message: otaOnlySubject + ' changed' },
      { ref: 'refs/tags/' + tag },
      { event: 'workflow_dispatch' },
    ]) {
      assert.equal(releaseExpression(validator.if, context), false);
      assert.equal(releaseGroup(workflow, context), groupPrefix + (context.ref ?? mainRef));
      assert.equal(releaseExpression(job.if, context), true);
    }
    for (const [context, builds] of [
      [{ result: 'success', skip: 'true' }, false],
      [{ result: 'success', skip: 'false' }, true],
      [{ result: 'success' }, false],
      [{ result: 'failure', skip: 'false' }, false],
      [{ result: 'cancelled' }, false],
      [{ result: 'skipped', cancelled: true }, false],
    ]) {
      assert.equal(releaseExpression(job.if, context), builds);
    }
  });

  test(platform + ' trusts the merged main SHA and handles GitHub eventual consistency', () => {
    const step = validator.steps[0];
    for (const [responses, context, output, calls] of [
      [[mergedPr()], {}, 'skip=true\n', 2],
      [[mergedPr()], { prNumber: '813' }, 'skip=true\n', 2],
      [[mergedPr()], { parent: 'b'.repeat(40) }, 'skip=true\n', 2],
      [[mergedPr('b'.repeat(40))], { parent: 'c'.repeat(40) }, 'skip=false\n', 1],
      [['error', { ...mergedPr(), merged: false }, mergedPr()], {}, 'skip=true\n', 4],
    ]) {
      assert.deepEqual(runClassifier(step, responses, context), { status: 0, stderr: '', output, calls });
    }
    for (const response of [
      'error',
      { ...mergedPr(), merged: false },
      { ...mergedPr(), base: { ref: 'other' } },
      mergedPr('not-a-sha'),
      mergedPr(null),
    ]) {
      const result = runClassifier(step, [response]);
      assert.equal(result.status, 1);
      assert.equal(result.output, '');
      assert.equal(result.calls, 3);
      assert.match(result.stderr, /Could not verify the merged main commit/);
    }
  });

  test(platform + ' refuses a marked push before API lookup unless the approval has a safe PR number and reviewed head', () => {
    const malformed = [null, '', '812', '812:fake', '812:' + 'B'.repeat(40), '812:' + '0'.repeat(40)];
    for (const approval of [...malformed, ...['0', '0812', '-812', '+812', ' 812', '812/merge', '812\n'].map((pr) => pr + ':' + reviewedHead)]) {
      const result = runClassifier(validator.steps[0], [mergedPr()], { approval });
      assert.equal(result.status, 1);
      assert.equal(result.calls, 0);
      assert.equal(result.output, '');
      assert.match(result.stderr, /STOREFRONT_OTA_ONLY_APPROVAL must specify the PR number and reviewed head SHA/);
    }
  });

  test(platform + ' requires the reviewed head and a complete, unique OTA-only file list', () => {
    const step = validator.steps[0];
    const source = fileAt('apps/mobile-storefront/app/wallet/savings/santa.tsx');
    const firstPage = Array.from({ length: 100 }, (_, n) => fileAt('apps/web/src/file-' + n + '.ts'));
    assert.deepEqual(runClassifier(step, [mergedPr(sha, 101)], { pages: [firstPage, [source]] }), {
      status: 0, stderr: '', output: 'skip=true\n', calls: 2,
    });
    for (const metadata of [mergedPr(sha, 1, sha), mergedPr(sha, 0), mergedPr(sha, 1.5), mergedPr(sha, '1'), mergedPr(sha, 3001)]) {
      const result = runClassifier(step, [metadata]);
      assert.equal(result.status, 1);
      assert.equal(result.calls, 1);
      assert.equal(result.output, '');
    }
    for (const [count, pages] of [
      [1, [[fileAt('apps/mobile-storefront/ios/AppDelegate.swift')]]],
      [1, [[fileAt('apps/mobile-storefront/config/new-build.js')]]],
      [1, [[fileAt('.github/workflows/other.yml')]]],
      [1, [[fileAt('apps/mobile-storefront/package.json')]]],
      [1, [[fileAt('pnpm-lock.yaml')]]],
      [1, [[fileAt(source.filename, 'renamed', 'apps/mobile-storefront/android/build.gradle')]]],
      [1, [[fileAt(source.filename, 'copied')]]],
      [2, [[source, source]]],
      [101, [firstPage]],
      [2, [[source], [firstPage[0]]]],
      [1, [source]],
      [1, 'error'],
    ]) {
      const result = runClassifier(step, [mergedPr(sha, count)], { pages });
      assert.equal(result.status, 1);
      assert.equal(result.calls, 2);
      assert.equal(result.output, '');
      assert.match(result.stderr, /complete OTA-only pull request file list/);
    }
  });

  test(platform + ' blocks a malformed marked push before looking up the pull request', () => {
    const step = validator.steps[0];
    for (const context of [
      { parent: null },
      { parent: '0'.repeat(40) },
      { parent: sha },
      { head: 'b'.repeat(40) },
      { head: null },
      { after: 'b'.repeat(40) },
      { after: null },
      { commits: ['b'.repeat(40), sha] },
      { commits: [sha, null] },
      { commits: ['b'.repeat(40)] },
      { commits: [] },
    ]) {
      const result = runClassifier(step, [mergedPr()], context);
      assert.equal(result.status, 1);
      assert.equal(result.calls, 0);
      assert.equal(result.output, '');
      assert.match(result.stderr, /Invalid Santa OTA-only push/);
    }
  });
  test(platform + ' release guard rejects any modification that lets another job perform work', () => {
    const yaml = repository.readFile(path);
    for (const mutate of [
      (value) => { value.jobs.unauthorized = { 'runs-on': 'ubuntu-24.04', steps: [{ run: 'true' }] }; },
      (value) => { value.jobs[santaValidatorId].steps.push({ uses: 'actions/checkout@v7' }); },
      (value) => { value.jobs[santaValidatorId].steps[0].run += 'git status\n'; },
      (value) => { value.jobs[santaValidatorId].permissions = { contents: 'write' }; },
      (value) => { value.jobs[santaValidatorId].env = { SECRET: 'injected credential' }; },
      (value) => { value.jobs[santaValidatorId]['runs-on'] = 'baci-android'; },
    ]) {
      const candidate = YAML.parse(yaml);
      mutate(candidate);
      const failures = collectPostCutoverFailures(withFiles({ [path]: YAML.stringify(candidate, { lineWidth: 0 }) }));
      assert.ok(failures.some((failure) => failure.includes('as its only job')));
    }
  });
}

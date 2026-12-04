import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import YAML from 'yaml';
import { evaluateExpression } from './review-first-ci/expression.mjs';
import {
  collectPostCutoverFailures,
  GATE_MARKER,
  OTA_GUARD_STEP,
  OTA_PUBLISH_WORKFLOW,
  OTA_WORKFLOW,
  RELEASE_GUARD_STEP,
} from './storefront-release-gate.mjs';
import {
  ANDROID_RELEASE,
  CI,
  IOS_RELEASE,
  repository,
  SUBMIT,
  withFiles,
} from './storefront-release-gate-fixtures.mjs';
import { readJob, readStep } from './storefront-release-gate-workflows.mjs';

const mainRef = 'refs/heads/main';
const sha = 'a'.repeat(40);
const approvedParent = 'd3ceed5a68162b31d0c08380b50e1ebdf6bdb374';
const otaOnlySubject = 'feat(storefront): launch Santa Savings Challenge [storefront-ota-only]';
const santaValidatorId = 'validate-santa-ota-only';

function releaseExpression(expression, {
  event = 'push',
  ref = mainRef,
  message = otaOnlySubject,
  parent = approvedParent,
  head = sha,
  after = sha,
  commits = [sha],
  firstCommitMessage = message,
  testflight = false,
} = {}) {
  // Flatten the push commit array for the repository's workflow test evaluator.
  return evaluateExpression(
    expression
      .replaceAll('github.event.commits[0].id', 'github.event.first_commit_id')
      .replaceAll('github.event.commits[0].message', 'github.event.first_commit_message')
      .replaceAll('github.event.commits[1]', 'github.event.has_second_commit'),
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
      'inputs.testflight_only': testflight,
    }
  );
}

function releaseGroup(workflow, context) {
  return workflow.concurrency.group.replace(/\$\{\{[\s\S]*?\}\}/g, (expression) =>
    releaseExpression(expression, context)
  );
}

test('the repository has completed the storefront release gate cutover and keeps restored triggers and source guards', () => {
  assert.deepEqual(collectPostCutoverFailures(repository), []);
});

test('TestFlight-only runs use separate cancellation and job queues', () => {
  const workflow = repository.readFile(IOS_RELEASE);
  const submitWorkflow = repository.readFile(SUBMIT);
  const testflightRun = "github.event_name == 'workflow_dispatch' && inputs.testflight_only";
  assert.equal(
    releaseGroup(YAML.parse(workflow), { event: 'workflow_dispatch', testflight: true }),
    'ios-storefront-release-refs/heads/main-testflight'
  );
  assert.ok(readJob(workflow, 'build-and-submit').includes("group: ${{ (" + testflightRun + ") && 'ios-storefront-testflight-upload' || 'ios-storefront-app-store-submission' }}"));
  assert.match(readJob(submitWorkflow, 'submit'), /group: ios-storefront-app-store-submission/);
  assert.match(
    workflow,
    /testflight_only:\n\s+description: 'Upload to TestFlight without submitting for App Review'\n\s+required: false\n\s+default: false\n\s+type: boolean/
  );
});

for (const [path, platform, jobId, tag] of [
  [IOS_RELEASE, 'ios', 'build-and-submit', 'v42-storefront-ios'],
  [ANDROID_RELEASE, 'android', 'build-and-deploy', 'v42-storefront'],
]) {
  test(platform + ' isolates and skips the one marked Santa push before allocating a native release job', () => {
    const workflow = YAML.parse(repository.readFile(path));
    const job = workflow.jobs[jobId];
    const groupPrefix = platform + '-storefront-release-';
    assert.equal(typeof job.if, 'string');

    for (const message of [otaOnlySubject, otaOnlySubject + '\n\nReviewed release notes']) {
      const context = { message };
      assert.equal(releaseExpression(job.if, context), false);
      assert.equal(releaseGroup(workflow, context), groupPrefix + sha);
    }

    const validator = workflow.jobs[santaValidatorId];
    assert.ok(validator, 'a malformed recognized push needs a fail-only validator');
    assert.equal(releaseExpression(validator.if), false);

    for (const context of [
      { parent: 'b'.repeat(40) },
      { parent: null },
      { head: 'b'.repeat(40) },
      { head: null },
      { after: 'b'.repeat(40) },
      { after: null },
      { commits: ['b'.repeat(40), sha] },
      { commits: [sha, 'b'.repeat(40)] },
      { commits: [sha, null] },
      { commits: ['b'.repeat(40)] },
      { commits: [] },
      { message: null, head: null, firstCommitMessage: otaOnlySubject },
    ]) {
      assert.equal(releaseExpression(job.if, context), false);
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
      assert.equal(releaseExpression(job.if, context), true);
      assert.equal(releaseExpression(validator.if, context), false);
      assert.equal(releaseGroup(workflow, context), groupPrefix + (context.ref ?? mainRef));
    }

    const result = spawnSync('bash', ['-e', '-c', validator.steps[0].run], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /expected one Santa squash commit on the approved main parent/);
  });

  test(platform + ' release guard rejects any modification that lets another job perform work', () => {
    const yaml = repository.readFile(path);
    const workflow = YAML.parse(yaml);
    const validator = workflow.jobs[santaValidatorId];
    assert.ok(validator);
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

test('post-cutover checks fail if restored triggers are dropped or the gate marker returns', () => {
  const ios = repository.readFile(IOS_RELEASE);
  const gatedIos = ios.replace(/on:\n  push:\n(?:    .*\n)*?    tags:/, 'on:\n  push:\n    tags:');
  assert.notEqual(gatedIos, ios, 'fixture must drop main branches and paths');
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [IOS_RELEASE]: gatedIos })), [
    `${IOS_RELEASE} push trigger must target branches: [main] (found: [])`,
    `${IOS_RELEASE} push trigger must include restored storefront paths`,
  ]);
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [GATE_MARKER]: '{}' })), [
    `${GATE_MARKER} must be removed once the storefront release gate is lifted`,
  ]);
  const restoredCiStep = repository
    .readFile(CI)
    .replace('      - name: Test CI change-scope resolver', '      - name: Test storefront release gate\n        run: echo x\n      - name: Test CI change-scope resolver');
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [CI]: restoredCiStep })), [
    `${CI} must remove the "Test storefront release gate" step after cutover`,
  ]);
});

test('the OTA guard stays in place and runs before the source is selected', () => {
  const ota = repository.readFile(OTA_WORKFLOW);
  const misplaced = `${OTA_WORKFLOW} must run the "${OTA_GUARD_STEP}" step right after its checkout and before "Validate and select reviewed source" in its export job`;
  const withoutGuard = ota.replace(`- name: ${OTA_GUARD_STEP}`, '- name: Renamed step');
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [OTA_WORKFLOW]: withoutGuard })), [misplaced]);
  const guard = readStep(readJob(ota, 'export'), OTA_GUARD_STEP).text;
  const loosened = guard.replaceAll(GATE_MARKER, '.github/other.json').replace('${{ inputs.source_sha }}', "${{ github.sha }}");
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [OTA_WORKFLOW]: ota.replace(guard, loosened) })), [
    `${OTA_WORKFLOW} "${OTA_GUARD_STEP}" must refuse sources that carry ${GATE_MARKER}`,
    `${OTA_WORKFLOW} "${OTA_GUARD_STEP}" must check SOURCE_SHA from inputs.source_sha`,
  ]);
  const refusalFailure = `${OTA_WORKFLOW} "${OTA_GUARD_STEP}" must refuse sources that carry ${GATE_MARKER}`;
  for (const [from, to] of [
    ['          held="$(git ls-tree --full-tree --name-only "$SOURCE_SHA" -- .github/storefront-release-gate.json)"', '          held=""  # .github/storefront-release-gate.json'],
    ['          if [[ -n "$held" ]]; then', '          if false; then'],
    ['          if ! [[ "$SOURCE_SHA" =~ ^[0-9a-f]{40}$ ]]; then', '          if false; then'],
    ['          if ! git cat-file -e "${SOURCE_SHA}^{commit}" 2>/dev/null; then', '          if false; then'],
    ['          set -euo pipefail\n          if ! [[', '          set -uo pipefail\n          if ! [['],
    ['          held="$(git', '          held="$(git ls-tree --full-tree --name-only "$SOURCE_SHA" -- x || true)"\n          held="$(git'],
    ["gate.md.' >&2\n            exit 1\n          fi", "gate.md.' >&2\n          fi\n          if false; then\n            exit 1\n          fi"],
  ]) {
    const mutated = guard.replace(from, to);
    assert.notEqual(mutated, guard, `fixture must change: ${from}`);
    assert.deepEqual(collectPostCutoverFailures(withFiles({ [OTA_WORKFLOW]: ota.replace(guard, mutated) })), [refusalFailure], from);
  }
  const skippable = guard.replace('        env:', '        continue-on-error: true\n        env:');
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [OTA_WORKFLOW]: ota.replace(guard, skippable) })), [
    `${OTA_WORKFLOW} "${OTA_GUARD_STEP}" must run unconditionally and fail the export`,
  ]);
});

test('the OTA export does not run anything before its checkout and guard', () => {
  const ota = repository.readFile(OTA_WORKFLOW);
  const first = ota.replace(/uses: actions\/checkout@\S+/, 'run: echo work before the guard');
  assert.notEqual(first, ota, 'fixture must replace the checkout');
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [OTA_WORKFLOW]: first })), [
    `${OTA_WORKFLOW} must start its export job with an actions/checkout step: nothing may run before the guard`,
  ]);
});

test('each store release and the manual submit refuse commits not on main before doing anything else', () => {
  const ios = repository.readFile(IOS_RELEASE);
  const guard = readStep(readJob(ios, 'build-and-submit'), RELEASE_GUARD_STEP).text;
  const misplaced = `${IOS_RELEASE} must run "${RELEASE_GUARD_STEP}" right after "Checkout" in its build-and-submit job`;
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [IOS_RELEASE]: ios.replace(`${guard}\n`, '') })), [misplaced]);
  const later = ios.replace(`${guard}\n`, '').replace('      - name: Setup pnpm\n', `${guard}\n      - name: Setup pnpm\n`);
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [IOS_RELEASE]: later })), [misplaced]);
  const loosened = guard.replace('refs/remotes/origin/main', 'HEAD').replace('${{ github.sha }}', '${{ inputs.build_number }}');
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [IOS_RELEASE]: ios.replace(guard, loosened) })), [
    `${IOS_RELEASE} "${RELEASE_GUARD_STEP}" must refuse a RELEASE_SHA from github.sha that is not on refs/remotes/origin/main`,
  ]);
  const skippable = guard.replace('        env:', "        if: github.event_name == 'push'\n        env:");
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [IOS_RELEASE]: ios.replace(guard, skippable) })), [
    `${IOS_RELEASE} "${RELEASE_GUARD_STEP}" must run unconditionally and fail the release`,
  ]);
  const android = repository.readFile(ANDROID_RELEASE);
  const shallow = android.replace(/(      - name: Checkout\n(?:        .*\n)*?)          fetch-depth: 0\n/, '$1');
  assert.notEqual(shallow, android, 'fixture must drop the full-history checkout');
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [ANDROID_RELEASE]: shallow })), [
    `${ANDROID_RELEASE} "Checkout" in its build-and-deploy job must fetch full history (fetch-depth: 0) so the guard can see main`,
  ]);
  const submit = repository.readFile(SUBMIT);
  const submitGuard = readStep(readJob(submit, 'submit'), RELEASE_GUARD_STEP).text;
  const submitMisplaced = `${SUBMIT} must run "${RELEASE_GUARD_STEP}" right after "Checkout" in its submit job`;
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [SUBMIT]: submit.replace(`${submitGuard}\n`, '') })), [submitMisplaced]);
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [SUBMIT]: submit.replace('          fetch-depth: 0\n', '') })), [
    `${SUBMIT} "Checkout" in its submit job must fetch full history (fetch-depth: 0) so the guard can see main`,
  ]);
});

test('the OTA publish workflow keeps its release gate refusal and rollback guards', () => {
  const publish = repository.readFile(OTA_PUBLISH_WORKFLOW);
  assert.ok(publish, `${OTA_PUBLISH_WORKFLOW} must exist`);
  const withoutGuard = publish.replace(`- name: ${OTA_GUARD_STEP}`, '- name: Renamed step');
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [OTA_PUBLISH_WORKFLOW]: withoutGuard })), [
    `${OTA_PUBLISH_WORKFLOW} must run the "${OTA_GUARD_STEP}" step right after its checkout and before "Validate and select reviewed source" in its publish job`,
  ]);
  const withoutRollbackGuard = publish.replace(
    '- name: Refuse rollback target held by the storefront release gate',
    '- name: Renamed rollback guard'
  );
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [OTA_PUBLISH_WORKFLOW]: withoutRollbackGuard })), [
    `${OTA_PUBLISH_WORKFLOW} must run "Refuse rollback target held by the storefront release gate" before "Rollback OTA update on ota.ogabassey.com and smoke-check manifest" in its publish job`,
  ]);
  const conditionalRollbackGuard = publish.replace(
    '- name: Refuse rollback target held by the storefront release gate\n',
    '- name: Refuse rollback target held by the storefront release gate\n        if: false\n'
  );
  assert.deepEqual(collectPostCutoverFailures(withFiles({ [OTA_PUBLISH_WORKFLOW]: conditionalRollbackGuard })), [
    `${OTA_PUBLISH_WORKFLOW} "Refuse rollback target held by the storefront release gate" must run unconditionally and fail gated rollbacks`,
  ]);
});

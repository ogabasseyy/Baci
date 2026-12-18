import assert from 'node:assert/strict';
import { test } from 'node:test';
import YAML from 'yaml';
import { evaluateExpression } from './review-first-ci/expression.mjs';
import {
  ANDROID_RELEASE,
  IOS_RELEASE,
  repository,
  withFiles,
} from './storefront-release-gate-fixtures.mjs';
import { releaseGuardFailures } from './storefront-release-gate-steps.mjs';
import { collectPostCutoverFailures } from './storefront-release-gate.mjs';

const holidayValidator = 'validate-santa-holiday-native-hold';
const holidayWorkflow = '.github/workflows/santa-holiday-native-hold.yml';
const previousValidator = 'validate-santa-ota-only';
const subject = 'feat(storefront): ship Santa holiday banners [santa-holiday-native-hold]';
const main = 'refs/heads/main';
const sha = 'a'.repeat(40);
const call = {
  uses: `./${holidayWorkflow}`,
  permissions: { contents: 'read', 'pull-requests': 'read' },
};

function evaluate(expression, {
  event = 'push', ref = main, message = subject, fallback, fallbackId = sha,
  result = 'skipped', previous = 'skipped', previousSkip, cancelled = false,
  testflight = false,
} = {}) {
  return evaluateExpression(expression
    .replaceAll('github.event.commits[0].id', 'github.event.first_commit_id')
    .replaceAll('github.event.commits[0].message', 'github.event.first_commit_message')
    .replaceAll('cancelled()', 'github.test_cancelled'), {
    'github.event_name': event,
    'github.ref': ref,
    'github.sha': sha,
    'github.event.head_commit.message': message,
    'github.event.first_commit_id': fallbackId,
    'github.event.first_commit_message': fallback,
    'github.test_cancelled': cancelled,
    'inputs.testflight_only': testflight,
    [`needs.${holidayValidator}.result`]: result,
    [`needs.${previousValidator}.result`]: previous,
    [`needs.${previousValidator}.outputs.skip`]: previousSkip,
  });
}

test('the active storefront release gate accepts its checked-out holiday verifier', () => {
  assert.deepEqual(collectPostCutoverFailures(repository), []);
});

for (const [path, jobId, group, tag, storefront] of [
  ['.github/workflows/ios-release.yml', 'build-and-submit', 'ios-release-', 'v1-admin-ios', false],
  ['.github/workflows/android-release.yml', 'build-and-deploy', null, 'v1-admin', false],
  [IOS_RELEASE, 'build-and-submit', 'ios-storefront-release-', 'v1-storefront-ios', true],
  [ANDROID_RELEASE, 'build-and-deploy', 'android-storefront-release-', 'v1-storefront', true],
]) {
  const workflow = YAML.parse(repository.readFile(path));

  test(path + ' isolates only the marked main push and fails closed before native allocation', () => {
    const { [jobId]: build, [holidayValidator]: validator } = workflow.jobs;
    assert.ok(validator, 'requires the reusable Santa holiday validator');
    const { if: condition, ...reusableCall } = validator;
    assert.deepEqual(reusableCall, call);
    assert.deepEqual(build.needs, storefront ? [previousValidator, holidayValidator] : [holidayValidator, 'ota-gate']);
    const adminOta = workflow.jobs['ota-gate'];
    if (!storefront) assert.equal(adminOta.needs, holidayValidator);
    const groupFor = (context) => workflow.concurrency?.group.replace(
      /\$\{\{[\s\S]*?\}\}/g, (expression) => evaluate(expression, context)
    );

    for (const context of [
      {}, { message: subject + '\n\nApproved release notes' },
      { message: null, fallback: subject },
    ]) {
      assert.equal(evaluate(condition, context), true);
      assert.equal(groupFor(context), group ? group + sha : undefined);
      for (const result of ['success', 'failure', 'cancelled', null]) {
        assert.equal(evaluate(build.if, { ...context, result }), false);
        if (!storefront) assert.equal(evaluate(adminOta.if, { ...context, result }), false);
      }
    }

    for (const context of [
      { message: 'Unmarked push', fallback: subject },
      { message: subject + ' changed' },
      { message: 'Other subject\n\n' + subject },
      { message: null, fallback: subject, fallbackId: 'b'.repeat(40) },
      // A later explicit operator release can select the same marked commit.
      { ref: 'refs/tags/' + tag, message: subject },
      { event: 'workflow_dispatch', message: subject },
    ]) {
      assert.equal(evaluate(condition, context), false);
      assert.equal(groupFor(context), group ? group + (context.ref ?? main) : undefined);
      assert.equal(evaluate(build.if, context), true);
      assert.equal(evaluate(build.if, { ...context, cancelled: true }), false);
      if (!storefront) {
        const isMainPush = (context.event ?? 'push') === 'push' && (context.ref ?? main) === main;
        assert.equal(evaluate(adminOta.if, context), isMainPush);
      }
    }

    if (group) {
      assert.equal(workflow.concurrency['cancel-in-progress'], jobId === 'build-and-submit');
    } else {
      assert.equal(workflow.concurrency, undefined);
    }
    if (jobId === 'build-and-deploy') {
      assert.deepEqual(build.concurrency, { group: 'production-prebuilt-deploy', 'cancel-in-progress': false });
    }
    if (path === IOS_RELEASE) {
      const manualTestflight = { event: 'workflow_dispatch', testflight: true };
      assert.equal(evaluate(condition, manualTestflight), false);
      assert.equal(groupFor(manualTestflight), group + main + '-testflight');
      assert.equal(evaluate(build.if, manualTestflight), true);
    }
  });

  if (storefront) {
    test(path + ' source guard accepts only the read-only reusable holiday job', () => {
      assert.deepEqual(releaseGuardFailures(path, repository.readFile(path), jobId), []);
      for (const additions of [
        { secrets: 'inherit' }, { permissions: { contents: 'write', 'pull-requests': 'read' } },
        { uses: './.github/workflows/unapproved.yml' }, { with: { scope: 'all' } },
        { if: '${{ always() }}' },
      ]) {
        const modified = structuredClone(workflow);
        Object.assign(modified.jobs[holidayValidator], additions);
        assert.match(releaseGuardFailures(path, YAML.stringify(modified), jobId).join('\n'), /as its only job/);
      }
    });

    test(path + ' source guard rejects missing or changed holiday verifier bytes', () => {
      const caller = repository.readFile(path);
      const reusable = repository.readFile(holidayWorkflow);
      for (const replacement of [null, `${reusable}# Changed workflow bytes\n`]) {
        const fixture = withFiles({ [holidayWorkflow]: replacement });
        assert.match(releaseGuardFailures(path, caller, jobId, fixture.readFile).join('\n'), /as its only job/);
      }
    });
  }
}

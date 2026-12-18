import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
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

test('the repository has completed the storefront release gate cutover and keeps restored triggers and source guards', () => {
  assert.deepEqual(collectPostCutoverFailures(repository), []);
});

test('the profile refresh has its own queue and builds read the same signing branch', () => {
  const workflow = repository.readFile(IOS_RELEASE);
  const submitWorkflow = repository.readFile(SUBMIT);
  const profileWorkflow = repository.readFile('.github/workflows/ios-storefront-signing-profile.yml');
  const testflight = "github.event_name == 'workflow_dispatch' && inputs.testflight_only";
  const testflightCancellation = "}}${{ (" + testflight + ") && '-testflight' || '' }}";
  const jobQueue = "group: ${{ (" + testflight + ") && 'ios-storefront-testflight-upload' || 'ios-storefront-app-store-submission' }}";
  assert.ok(workflow.includes(`${testflightCancellation}\n  cancel-in-progress: true`));
  assert.ok(readJob(workflow, 'build-and-submit').includes(`${jobQueue}\n      cancel-in-progress: false`));
  assert.match(readJob(submitWorkflow, 'submit'), /group: ios-storefront-app-store-submission\n\s+cancel-in-progress: false/);
  assert.match(workflow, /testflight_only:\n\s+description: 'Upload to TestFlight without submitting for App Review'\n\s+required: false\n\s+default: false\n\s+type: boolean/);
  assert.match(readJob(profileWorkflow, 'refresh-app-attest'), /group: ios-storefront-signing-profile\n\s+cancel-in-progress: false/);
  for (const text of [workflow, profileWorkflow]) {
    assert.ok(text.includes("MATCH_GIT_BRANCH: ${{ vars.OGABASSEY_MATCH_GIT_BRANCH || 'master' }}"));
  }
  assert.match(repository.readFile('apps/mobile-storefront/fastlane/Matchfile'), /git_branch\(ENV\.fetch\("MATCH_GIT_BRANCH", "master"\)\)/);
});

test('refuses non-main signing profile dispatch before allocating a signing runner', () => {
  const workflow = repository.readFile('.github/workflows/ios-storefront-signing-profile.yml');
  const guard = readJob(workflow, 'validate-source');
  const refresh = readJob(workflow, 'refresh-app-attest');
  assert.match(refresh, /needs: validate-source/);
  assert.doesNotMatch(guard, /environment:|secrets\./);
  assert.match(guard, /fetch-depth: 0/);
  const revision = readStep(guard, 'Confirm the dispatched commit is the main tip')?.run;
  assert.ok(revision);
  for (const [sha, status] of [['active-main', 0], ['superseded-main', 1]]) {
    const result = spawnSync('bash', ['-c', 'git() { printf "active-main\\n"; }\n' + revision], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_SHA: sha },
    });
    assert.equal(result.status, status, result.stderr || result.stdout);
  }
  const command = readStep(guard, 'Refuse signing profile sources that are not on main')?.run;
  assert.ok(command, 'read the actual signing dispatch guard');
  for (const [ref, status] of [['refs/heads/main', 0], ['refs/heads/topic', 1], ['refs/tags/main', 1]]) {
    const result = spawnSync('bash', ['-c', command], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_REF: ref },
    });
    assert.equal(result.status, status, result.stderr || result.stdout);
  }
});

test('publishes only a verified replacement of the existing Ogabassey profile', () => {
  const workflow = repository.readFile('.github/workflows/ios-storefront-signing-profile.yml');
  const job = readJob(workflow, 'refresh-app-attest');
  const step = readStep(job, 'Refresh and verify the existing Ogabassey profile');
  const command = step?.run;
  assert.ok(command, 'read the actual signing workflow command');
  assert.match(command, /--branch="\$MATCH_GIT_BRANCH"/);
  const stubs = `
    git() {
      case "$1/\${3:-}" in
        check-ref-format/*) [[ "$2" == "refs/heads/$MATCH_GIT_BRANCH" && -n "$MATCH_GIT_BRANCH" ]] ;;
        clone/*) : ;;
        -C/rev-parse) echo original ;;
        -C/diff) [[ "$6" == -O/dev/null ]] && printf '%s' "$FIXTURE_DIFF" ;;
        -C/show) [[ "$4" == "refs/heads/$MATCH_GIT_BRANCH:match_version.txt" ]] && printf '%s' "$FIXTURE_MATCH_VERSION" ;;
        -C/push) [[ "$6" == "refs/heads/$MATCH_GIT_BRANCH:refs/heads/$MATCH_GIT_BRANCH" ]] && echo 'fixture-push' ;;
        *) return 99 ;;
      esac
    }
    bundle() { return "$FIXTURE_FASTLANE_STATUS"; }
  `;
  const profile = 'profiles/appstore/AppStore_com.ogabassey.app.mobileprovision';
  const matchVersion = 'match_version.txt';
  for (const fixture of [
    { diff: `M\t${profile}`, lane: 0, status: 0, pushes: true },
    { diff: `M\t${matchVersion}\nM\t${profile}`, lane: 0, status: 0, pushes: true },
    { diff: `A\t${matchVersion}\nM\t${profile}`, lane: 0, status: 0, pushes: true },
    { diff: `M\t${matchVersion}\nM\t${profile}`, version: '2.240.1\ninvalid', lane: 0, status: 1, pushes: false },
    { diff: `M\t${matchVersion}\nM\t${profile}`, version: '', lane: 0, status: 1, pushes: false },
    { branch: 'signing/main', diff: `M\t${profile}`, lane: 0, status: 0, pushes: true },
    { branch: '', diff: `M\t${profile}`, lane: 0, status: 1, pushes: false },
    { branch: '--origin', diff: `M\t${profile}`, lane: 0, status: 1, pushes: false },
    { diff: '', lane: 0, status: 0, pushes: false },
    { diff: `M\t${profile}\nM\tcerts/dist/current.p12`, lane: 0, status: 1, pushes: false },
    { diff: `M\tcerts/dist/current.p12\nM\t${matchVersion}\nM\t${profile}`, lane: 0, status: 1, pushes: false },
    { diff: `M\t${matchVersion}\nM\t${profile}\nM\tprofiles/appstore/AppStore_com.ogabassey.baci.mobileprovision`, lane: 0, status: 1, pushes: false },
    { diff: `D\t${matchVersion}\nM\t${profile}`, lane: 0, status: 1, pushes: false },
    { diff: `M\t${matchVersion}`, lane: 0, status: 1, pushes: false },
    { diff: `A\t${profile}`, lane: 0, status: 1, pushes: false },
    { diff: `M\t${profile}`, lane: 3, status: 3, pushes: false },
    { key: '', diff: `M\t${profile}`, lane: 0, status: 1, pushes: false },
    { signingRepository: '', diff: `M\t${profile}`, lane: 0, status: 1, pushes: false },
  ]) {
    const result = spawnSync('bash', ['-c', stubs + command], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        ASC_API_KEY_PATH: fixture.key ?? process.execPath,
        FIXTURE_DIFF: fixture.diff,
        FIXTURE_FASTLANE_STATUS: String(fixture.lane),
        FIXTURE_MATCH_VERSION: fixture.version ?? '2.240.1',
        MATCH_GIT_URL: fixture.signingRepository ?? 'fixture-only',
        MATCH_GIT_BRANCH: fixture.branch ?? 'master',
        OGABASSEY_MATCH_STAGING_CLONE: 'fixture-clone',
      },
    });
    assert.equal(result.status, fixture.status, result.stdout + result.stderr);
    assert.equal(result.stdout.includes('fixture-push'), fixture.pushes);
  }
});

test('uses and removes a run-specific Fastlane keychain without changing the default', () => {
  const workflow = repository.readFile('.github/workflows/ios-storefront-signing-profile.yml');
  const refresh = readJob(workflow, 'refresh-app-attest');
  assert.ok(refresh.includes('FL_SETUP_CI_KEYCHAIN_NAME: ogabassey-profile-${{ github.run_id }}-${{ github.run_attempt }}'));
  assert.match(refresh, /FL_SETUP_CI_SET_DEFAULT_KEYCHAIN: 'false'/);
  const cleanup = readStep(refresh, 'Remove runner signing material');
  assert.match(cleanup?.run, /security delete-keychain "\$keychain"/);
  assert.match(cleanup?.run, /\$HOME\/Library\/Keychains\/\$FL_SETUP_CI_KEYCHAIN_NAME/);
});

test('pins GitHub host verification for the Match write key and removes its files', () => {
  const workflow = repository.readFile('.github/workflows/ios-storefront-signing-profile.yml');
  const refresh = readJob(workflow, 'refresh-app-attest');
  const configure = readStep(refresh, 'Configure signing repository access')?.run;
  assert.match(configure, /github\.com ssh-ed25519/);
  assert.match(configure, /StrictHostKeyChecking=yes/);
  assert.match(configure, /UserKnownHostsFile=/);
  const cleanup = readStep(refresh, 'Remove runner signing material')?.run;
  assert.match(cleanup, /ogabassey-profile-ssh\/deploy_key/);
  assert.match(cleanup, /ogabassey-profile-ssh\/known_hosts/);
  assert.match(cleanup, /"\$OGABASSEY_MATCH_STAGING_CLONE"/);
});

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

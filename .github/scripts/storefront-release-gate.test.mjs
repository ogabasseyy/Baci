import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  collectGateFailures,
  GATE_MARKER,
  GATE_RUNBOOK,
  OTA_GUARD_STEP,
  OTA_WORKFLOW,
  parseGateMarker,
} from './storefront-release-gate.mjs';
import {
  CI,
  PIN_SHEET,
  PIN_SHEET_SERVER_OFF,
  repository,
  withGatedFiles,
} from './storefront-release-gate-fixtures.mjs';
import { readJob, readStep } from './storefront-release-gate-workflows.mjs';

test('the gate fails when a new PiggyVest mobile file lacks a server-off test', () => {
  const failures = collectGateFailures(withGatedFiles({ [PIN_SHEET]: 'export function WalletPinSheet() {}' }));
  assert.deepEqual(failures, [
    `${PIN_SHEET} is a new or changed PiggyVest storefront file without a server-off test: add ${PIN_SHEET_SERVER_OFF} (see ${GATE_RUNBOOK})`,
  ]);
  const placeholder = withGatedFiles({ [PIN_SHEET]: 'export function WalletPinSheet() {}', [PIN_SHEET_SERVER_OFF]: "test('off', () => {});" });
  assert.deepEqual(collectGateFailures(placeholder), [
    `${PIN_SHEET} is a new or changed PiggyVest storefront file whose server-off test ${PIN_SHEET_SERVER_OFF} does not import it or lacks a live test with an assertion (see ${GATE_RUNBOOK})`,
  ]);
  const covered = withGatedFiles({
    [PIN_SHEET]: 'export function WalletPinSheet() {}',
    [PIN_SHEET_SERVER_OFF]: "import { WalletPinSheet } from './WalletPinSheet';\ntest('off', () => { expect(WalletPinSheet).toBeDefined(); });",
  });
  assert.deepEqual(collectGateFailures(covered), []);
});

test('the gate fails when another workflow ships or dispatches the storefront', () => {
  const easUpdate = 'on:\n  push:\n    branches: [main]\njobs:\n  ota:\n    steps:\n      - working-directory: apps/mobile-storefront\n        run: npx eas update\n';
  const dispatcher = 'on:\n  push:\n    branches: [main]\njobs:\n  a:\n    steps:\n      - run: gh workflow run ios-storefront-release.yml\n';
  assert.deepEqual(
    collectGateFailures(
      withGatedFiles({ '.github/workflows/eas-update.yml': easUpdate, '.github/workflows/nightly.yml': dispatcher })
    ),
    [
      '.github/workflows/eas-update.yml builds or ships the storefront app but is not covered by the storefront release gate',
      '.github/workflows/nightly.yml dispatches the gated .github/workflows/ios-storefront-release.yml',
    ]
  );
  const byName = 'on:\n  push:\n    branches: [main]\njobs:\n  a:\n    steps:\n      - run: gh workflow run "iOS Storefront Production Release" --ref main\n';
  const shippingAction = 'runs:\n  using: composite\n  steps:\n    - working-directory: apps/mobile-storefront\n      run: bundle exec fastlane ios release\n      shell: bash\n';
  const failures = collectGateFailures(
    withGatedFiles({ '.github/workflows/train.yml': byName, '.github/actions/ship-storefront/action.yml': shippingAction })
  );
  assert.equal(failures.length, 2);
  assert.equal(failures[0], '.github/actions/ship-storefront/action.yml builds or ships the storefront app but is not covered by the storefront release gate');
  assert.match(failures[1], /^\.github\/workflows\/train\.yml starts a workflow the storefront release gate cannot identify/);
});

test('the gate fails closed without its marker, runbook or a reachable baseline', () => {
  assert.deepEqual(collectGateFailures(withGatedFiles({ [GATE_MARKER]: null })), [
    `${GATE_MARKER} is missing: the storefront release gate needs its marker (see ${GATE_RUNBOOK})`,
  ]);
  assert.deepEqual(collectGateFailures(withGatedFiles({ [GATE_RUNBOOK]: null })), [`${GATE_RUNBOOK} is missing`]);
  const unknownBaseline = JSON.stringify({
    baseline_commit: 'f'.repeat(40),
    purpose: 'Synthetic active gate fixture',
    runbook: GATE_RUNBOOK,
  });
  assert.deepEqual(collectGateFailures(withGatedFiles({ [GATE_MARKER]: unknownBaseline })), [
    `${GATE_MARKER} baseline_commit ${'f'.repeat(40)} must be a commit on main (refs/remotes/origin/main) that HEAD contains; the gate needs full git history`,
  ]);
});

test('the marker has exactly its documented fields', () => {
  const valid = { baseline_commit: 'a'.repeat(40), purpose: 'Hold storefront releases.', runbook: GATE_RUNBOOK };
  assert.deepEqual(parseGateMarker(JSON.stringify(valid)), { marker: valid });
  const invalid = {
    'not JSON': '{',
    'extra field': JSON.stringify({ ...valid, exempt: [] }),
    'short commit': JSON.stringify({ ...valid, baseline_commit: 'abc123' }),
    'empty purpose': JSON.stringify({ ...valid, purpose: ' ' }),
    'other runbook': JSON.stringify({ ...valid, runbook: 'docs/other.md' }),
    'array': '[]',
  };
  for (const [label, text] of Object.entries(invalid)) {
    assert.ok(parseGateMarker(text).error, label);
  }
});

test('the OTA guard fails single-job enforcement when moved to another job while gated', () => {
  const ota = repository.readFile(OTA_WORKFLOW);
  const misplaced = `${OTA_WORKFLOW} must run the "${OTA_GUARD_STEP}" step right after its checkout and before "Validate and select reviewed source" in its export job`;
  const guard = readStep(readJob(ota, 'export'), OTA_GUARD_STEP).text;
  const ownJob = ota
    .replace(`${guard}\n`, '')
    .replace('  export:\n', `  gate:\n    runs-on: ubuntu-24.04\n    steps:\n${guard}\n  export:\n`);
  assert.notEqual(ownJob, ota, 'fixture must move the guard');
  assert.deepEqual(collectGateFailures(withGatedFiles({ [OTA_WORKFLOW]: ownJob })), [
    `${OTA_WORKFLOW} must keep a single job (found: gate, export): the gate guards cover one job`,
    misplaced,
  ]);
});

test('CI must run every gate test, unconditionally, in its changes job while gated', () => {
  const gated = withGatedFiles();
  const ci = gated.readFile(CI);
  const step = readStep(readJob(ci, 'changes'), 'Test storefront release gate').text;
  const softened = step.replace('        run:', '        continue-on-error: true\n        run:');
  assert.deepEqual(collectGateFailures(withGatedFiles({ [CI]: ci.replace(step, softened) })), [
    `${CI} "Test storefront release gate" must run unconditionally in its changes job`,
  ]);
  const skipped = step.replace('        run:', "        if: github.event_name == 'push'\n        run:");
  assert.deepEqual(collectGateFailures(withGatedFiles({ [CI]: ci.replace(step, skipped) })), [
    `${CI} "Test storefront release gate" must run unconditionally in its changes job`,
  ]);
  const narrowed = step.replace(' .github/scripts/storefront-release-gate-git.test.mjs', '');
  assert.notEqual(narrowed, step, 'fixture must drop a gate test');
  assert.deepEqual(collectGateFailures(withGatedFiles({ [CI]: ci.replace(step, narrowed) })), [
    `${CI} "Test storefront release gate" must run node --test with .github/scripts/storefront-release-gate-git.test.mjs`,
  ]);
  assert.deepEqual(collectGateFailures(withGatedFiles({ [CI]: ci.replace(`${step}\n`, '') })), [
    `${CI} must run the "Test storefront release gate" step in its changes job`,
  ]);
  const jobSkipped = ci.replace('  changes:\n', "  changes:\n    if: github.event_name == 'push'\n");
  assert.notEqual(jobSkipped, ci, 'fixture must add a job condition');
  assert.deepEqual(collectGateFailures(withGatedFiles({ [CI]: jobSkipped })), [`${CI} changes job must run unconditionally`]);
});

test('shipping split across a caller workflow and a local composite action still fails the gate', () => {
  const caller = [
    'name: Nightly',
    'on:',
    '  workflow_dispatch:',
    'jobs:',
    '  ship:',
    '    runs-on: ubuntu-24.04',
    '    steps:',
    '      - uses: ./.github/actions/zz-ship',
    '        with:',
    '          dir: apps/mobile-storefront',
    '',
  ].join('\n');
  const action = "runs:\n  using: composite\n  steps:\n    - shell: bash\n      run: bundle exec fastlane ios release\n";
  const failures = collectGateFailures(
    withGatedFiles({ '.github/workflows/zz-nightly.yml': caller, '.github/actions/zz-ship/action.yml': action })
  );
  assert.ok(
    failures.includes('.github/workflows/zz-nightly.yml builds or ships the storefront app but is not covered by the storefront release gate'),
    failures.join('\n')
  );
});

test('a workflow that pushes a release tag fails the gate', () => {
  const tagger = 'name: Tagger\non:\n  workflow_dispatch:\njobs:\n  tag:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: git push origin v999-storefront\n';
  const failures = collectGateFailures(withGatedFiles({ '.github/workflows/zz-tagger.yml': tagger }));
  assert.equal(failures.filter((failure) => failure.startsWith('.github/workflows/zz-tagger.yml creates a release tag')).length, 1);
});

test('the gate fails when a workflow ships the storefront through a package script that never names the app', () => {
  const withScripts = (file, scripts) => {
    const manifest = JSON.parse(repository.readFile(file));
    return JSON.stringify({ ...manifest, scripts: { ...manifest.scripts, ...scripts } });
  };
  const root = withScripts('package.json', { 'zz:ship': 'turbo run zz:upload' });
  const storefront = withScripts('apps/mobile-storefront/package.json', { 'zz:upload': 'eas submit --platform ios' });
  const workflow = 'on:\n  push:\n    branches: [main]\njobs:\n  a:\n    steps:\n      - run: pnpm run zz:ship\n';
  const failures = collectGateFailures(
    withGatedFiles({ '.github/workflows/nightly-ship.yml': workflow, 'package.json': root, 'apps/mobile-storefront/package.json': storefront })
  );
  assert.ok(
    failures.includes('.github/workflows/nightly-ship.yml builds or ships the storefront app but is not covered by the storefront release gate'),
    failures.join('\n')
  );
});

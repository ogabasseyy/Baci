import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  createCcacheFixtureProject,
  resolveGradleCommand,
  runCcacheFixture,
} from './android-ccache-init-fixtures.mjs';

function launcherEntries(bin) {
  return [
    {
      type: 'java.lang.String',
      value: `-DCMAKE_C_COMPILER_LAUNCHER=${bin}`,
    },
    {
      type: 'java.lang.String',
      value: `-DCMAKE_CXX_COMPILER_LAUNCHER=${bin}`,
    },
  ];
}

test('android-ccache.init.gradle injects plain java.lang.String launchers across apps, CMake libs, fallbacks, and included builds while honoring env flags and existing launchers', (t) => {
  const gradleCmd = resolveGradleCommand();
  const rootDir = mkdtempSync(join(tmpdir(), 'baci-ccache-init-'));
  t.after(() => rmSync(rootDir, { force: true, recursive: true }));
  createCcacheFixtureProject(rootDir);

  const presetBoth = [
    { type: 'java.lang.String', value: '-DCMAKE_C_COMPILER_LAUNCHER=/custom/c' },
    {
      type: 'java.lang.String',
      value: '-DCMAKE_CXX_COMPILER_LAUNCHER=/custom/cxx',
    },
  ];
  const presetCOnly = [
    { type: 'java.lang.String', value: '-DCMAKE_C_COMPILER_LAUNCHER=/custom/c' },
  ];

  // 1. Disabled when BACI_ANDROID_CCACHE is unset or explicitly 0
  for (const disabledEnv of [
    {},
    { BACI_ANDROID_CCACHE: '0', BACI_CCACHE_BIN: '/opt/ignored/ccache' },
  ]) {
    const report = runCcacheFixture(rootDir, gradleCmd, disabledEnv);
    assert.deepEqual(report.get(':app-with-components'), []);
    assert.deepEqual(report.get(':app-after-evaluate'), []);
    assert.deepEqual(report.get(':lib-with-cmake'), []);
    assert.deepEqual(report.get(':lib-no-cmake'), []);
    assert.deepEqual(report.get(':lib-after-evaluate'), []);
    assert.deepEqual(report.get('included-native'), []);
    assert.deepEqual(report.get(':lib-preset-launchers'), presetBoth);
    assert.deepEqual(report.get(':lib-partial-preset'), presetCOnly);
    assert.equal(report.get(':lib-null-cmake-args'), null);
  }

  // 2. Enabled with custom BACI_CCACHE_BIN (surrounding whitespace trimmed)
  const customBin = '/opt/runner/ccache';
  const expectedCustom = launcherEntries(customBin);
  const enabledReport = runCcacheFixture(rootDir, gradleCmd, {
    BACI_ANDROID_CCACHE: '1',
    BACI_CCACHE_BIN: `  ${customBin}  `,
  });
  assert.deepEqual(enabledReport.get(':app-with-components'), expectedCustom);
  assert.deepEqual(enabledReport.get(':app-after-evaluate'), expectedCustom);
  assert.deepEqual(enabledReport.get(':lib-with-cmake'), expectedCustom);
  assert.deepEqual(enabledReport.get(':lib-no-cmake'), []);
  assert.deepEqual(enabledReport.get(':lib-after-evaluate'), expectedCustom);
  assert.deepEqual(enabledReport.get('included-native'), expectedCustom);
  assert.deepEqual(enabledReport.get(':lib-preset-launchers'), presetBoth);
  assert.deepEqual(enabledReport.get(':lib-partial-preset'), [
    ...presetCOnly,
    {
      type: 'java.lang.String',
      value: `-DCMAKE_CXX_COMPILER_LAUNCHER=${customBin}`,
    },
  ]);
  assert.equal(enabledReport.get(':lib-null-cmake-args'), null);

  // 3. Enabled with blank BACI_CCACHE_BIN defaults to plain "ccache"
  const expectedDefault = launcherEntries('ccache');
  const defaultBinReport = runCcacheFixture(rootDir, gradleCmd, {
    BACI_ANDROID_CCACHE: '1',
    BACI_CCACHE_BIN: '   ',
  });
  assert.deepEqual(defaultBinReport.get(':app-with-components'), expectedDefault);
  assert.deepEqual(defaultBinReport.get(':lib-with-cmake'), expectedDefault);
  assert.deepEqual(defaultBinReport.get('included-native'), expectedDefault);
  assert.deepEqual(defaultBinReport.get(':lib-no-cmake'), []);
});

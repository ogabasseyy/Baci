import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  GATE_MARKER,
  GATE_RUNBOOK,
  gitRepository,
} from './storefront-release-gate.mjs';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const repository = gitRepository(ROOT);
export const IOS_RELEASE = '.github/workflows/ios-storefront-release.yml';
export const ANDROID_RELEASE = '.github/workflows/android-storefront-release.yml';
export const SUBMIT = '.github/workflows/ios-storefront-submit.yml';
export const CI = '.github/workflows/ci.yml';
export const PIN_SHEET =
  'apps/mobile-storefront/components/wallet/WalletPinSheet.tsx';
export const PIN_SHEET_SERVER_OFF =
  'apps/mobile-storefront/components/wallet/WalletPinSheet.server-off.test.tsx';

const ORIGIN_MAIN_SHA = execFileSync(
  'git',
  ['merge-base', 'HEAD', 'refs/remotes/origin/main'],
  { cwd: ROOT, encoding: 'utf8' }
).trim();

const GATE_TEST_FILES = repository
  .listTracked('.github/scripts')
  .filter((file) =>
    /^\.github\/scripts\/storefront-release-gate(?:-[\w-]+)?\.test\.mjs$/.test(
      file
    )
  )
  .sort();

/** The real repository with some files replaced, added (string) or removed (null). */
export function withFiles(files) {
  const added = Object.keys(files).filter((file) => files[file] !== null);
  return {
    ...repository,
    readFile: (file) =>
      Object.hasOwn(files, file)
        ? (files[file] ?? undefined)
        : repository.readFile(file),
    listWorkflows: () => [
      ...new Set([
        ...repository.listWorkflows(),
        ...added.filter((file) => file.startsWith('.github/workflows/')),
      ]),
    ],
    listActions: () => [
      ...new Set([
        ...repository.listActions(),
        ...added.filter((file) => file.startsWith('.github/actions/')),
      ]),
    ],
    listTracked: (root) => [
      ...new Set([
        ...repository.listTracked(root),
        ...added.filter((file) => file.startsWith(`${root}/`)),
      ]),
    ],
  };
}

/** Synthesizes the pre-cutover active gate state against a safe merge-base commit. */
export function withGatedFiles(files = {}) {
  const gatedIos = repository
    .readFile(IOS_RELEASE)
    .replace(/on:\n  push:\n(?:    .*\n)*?    tags:/, 'on:\n  push:\n    tags:');
  const gatedAndroid = repository
    .readFile(ANDROID_RELEASE)
    .replace(/on:\n  push:\n(?:    .*\n)*?    tags:/, 'on:\n  push:\n    tags:');
  const ciStep = `      - name: Test storefront release gate\n        run: node --test ${GATE_TEST_FILES.join(' ')}\n`;
  const gatedCi = repository
    .readFile(CI)
    .replace(
      '      - name: Test CI change-scope resolver',
      `${ciStep}      - name: Test CI change-scope resolver`
    );
  return withFiles({
    [GATE_MARKER]: JSON.stringify({
      baseline_commit: ORIGIN_MAIN_SHA,
      purpose: 'Synthetic active gate fixture',
      runbook: GATE_RUNBOOK,
    }),
    [IOS_RELEASE]: gatedIos,
    [ANDROID_RELEASE]: gatedAndroid,
    [CI]: gatedCi,
    ...files,
  });
}

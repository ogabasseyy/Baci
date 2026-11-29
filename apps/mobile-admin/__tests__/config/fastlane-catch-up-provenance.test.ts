// @vitest-environment node
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { mainRun, releaseSettings, runCandidate } from './catch-up-world';

const releaseWorkflow = readFileSync(
  resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../.github/workflows/ios-release.yml'
  ),
  'utf8'
);

// A full page of manual runs, numbers 800 down to 701, all newer than 607's.
const newerManualRuns = Array.from({ length: 100 }, (_, index) => ({
  number: 800 - index,
  event: 'workflow_dispatch',
}));

describe('admin iOS catch-up: proving a build came from main', () => {
  it('passes over a build whose version is not the one main uploaded', () => {
    // Same build number as main's 607, uploaded from elsewhere as 2.1.
    const output = runCandidate({
      builds: [{ number: 607, version: '2.1.607' }, { number: 607 }],
      runs: [mainRun(607)],
    });
    expect(output).toContain('send=2.0.607 build=607');

    const other = runCandidate({
      builds: [{ number: 607, version: '2.1.607' }],
    });
    expect(other).toContain('send=none');
  });

  it('takes the version from the release workflow of that run', () => {
    const output = runCandidate({
      builds: [{ number: 607, version: '2.1.607' }],
      releaseWorkflow: releaseSettings('2.1'),
    });
    expect(output).toContain('send=2.1.607 build=607');
  });

  it('numbers a run with its own offset, not a later one', () => {
    // The offset changed after run 577, which starts no release by itself.
    const output = runCandidate({
      builds: [{ number: 607 }, { number: 677 }],
      runs: [mainRun(607)],
      environment: { BUILD_NUMBER_BASE: '100' },
    });
    expect(output).toContain('send=2.0.607 build=607');
  });

  it('follows the offset the run itself had', () => {
    const output = runCandidate({
      builds: [{ number: 607 }, { number: 677 }],
      runs: [mainRun(607, { offset: 100 })],
    });
    expect(output).toContain('send=2.0.677 build=677');
  });

  it('can read both settings of the real release workflow', () => {
    const setting = (name: string) =>
      releaseWorkflow.match(new RegExp(`^ {2}${name}: '(.+)'$`, 'm'))?.[1];
    const majorMinor = setting('APP_VERSION_MAJOR_MINOR');
    const offset = Number(setting('BUILD_NUMBER_BASE'));
    expect(majorMinor).toBeDefined();
    expect(offset).toBeGreaterThanOrEqual(0);
    const output = runCandidate({
      live: '1.0',
      builds: [{ number: 607, version: `${majorMinor}.607` }],
      runs: [{ number: 607 - offset }],
      releaseWorkflow,
    });
    expect(output).toContain(`send=${majorMinor}.607 build=607`);
  });

  it('sends the latest release after the major.minor was lowered', () => {
    const output = runCandidate({
      builds: [
        { number: 600, version: '3.0.600' },
        { number: 601, version: '2.1.601' },
      ],
      live: '2.0.599',
      runs: [
        mainRun(601, { majorMinor: '2.1' }),
        mainRun(600, { majorMinor: '3.0' }),
      ],
    });
    expect(output).toContain('send=2.1.601 build=601');
  });

  it('reads older pages of release runs until it finds the main run', () => {
    const output = runCandidate({
      builds: [{ number: 607 }],
      runs: [...newerManualRuns, mainRun(607)],
    });
    expect(output).toContain('send=2.0.607 build=607');
  });

  it('reads no older page once it has found a release from main', () => {
    const output = runCandidate({
      builds: [{ number: 900 }],
      runs: [mainRun(900), ...newerManualRuns],
    });
    expect(output).toContain('send=2.0.900 build=900');
    expect(output).not.toContain('runs page 2');
  });

  it('sends nothing when no release from main exists', () => {
    const output = runCandidate({
      builds: [{ number: 607 }],
      runs: newerManualRuns,
    });
    expect(output).toContain('no release from main was found');
    expect(output).toContain('send=none');
  });

  it('fails visibly when the offset line cannot be read', () => {
    const output = runCandidate({
      builds: [{ number: 607 }],
      releaseWorkflow: "env:\n  APP_VERSION_MAJOR_MINOR: '2.0'\n",
    });
    expect(output).toContain('FAIL Could not read BUILD_NUMBER_BASE');
  });

  it('fails visibly when the version line cannot be read', () => {
    const output = runCandidate({
      builds: [{ number: 607 }],
      releaseWorkflow: 'env:\n  APP_VERSION_MAJOR_MINOR: 2.0\n',
    });
    expect(output).toContain('FAIL Could not read APP_VERSION_MAJOR_MINOR');
  });
});

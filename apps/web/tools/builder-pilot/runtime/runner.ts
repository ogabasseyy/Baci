import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  lstat,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { pilotRunnerPin } from '@/schemas/builder-pilot-runtime';
import {
  resolveRunnerInputLimit,
  resolveRunnerOutputLimit,
} from '@/schemas/experience-runner-transport';
import {
  fileDigest,
  inventoryInstallationTree,
} from '../../experience-runner/installation-inventory';
import type { QualificationKind } from '../../experience-runner/local-oci-executor';
import { makeOCISpec } from '../../experience-runner/oci-policy';
import { createRunnerHandler } from '../../experience-runner/runner-transport';
import { assertPrivateDirectory } from '../private-directory';
import { startPilotLoopback } from './loopback';

const installationRoot = '/var/tmp/baci-experience-builder-pilot';
const jobRoot = '/var/lib/baci-builder-pilot/jobs';
const runsc = '/usr/local/bin/runsc';
const rootlessKit = '/usr/bin/rootlesskit';
const entries: Partial<
  Record<QualificationKind, readonly [string, 'node24' | 'browser']>
> = {
  capture: ['capture-worker.mjs', 'browser'],
  checks: ['browser-checks.mjs', 'browser'],
  performance: ['performance-worker.mjs', 'browser'],
  prerender: ['prerender-worker.mjs', 'node24'],
  'prerender-build': ['prerender-build-worker.mjs', 'node24'],
  'prerender-checks': ['prerender-browser-worker.mjs', 'browser'],
  'storefront-worker-build': ['storefront-worker-build.mjs', 'node24'],
};

async function assertRootOwned(path: string, sticky = false) {
  const stat = await lstat(path);
  if (
    stat.uid !== 0 ||
    stat.isSymbolicLink() ||
    ((stat.mode & 0o022) !== 0 && !(sticky && stat.mode & 0o1000))
  )
    throw Error('UNTRUSTED_RUNNER_INSTALLATION');
}

async function assertServiceCgroup() {
  const memberships = (await readFile('/proc/self/cgroup', 'utf8')).trim();
  const scope =
    /^0::(\/system\.slice\/baci-builder-pilot-runner\.service)$/.exec(
      memberships
    )?.[1];
  if (!scope) throw Error('PILOT_RUNNER_CGROUP_REQUIRED');
  const directory = `/sys/fs/cgroup${scope}`;
  const [memory, swap, tasks, cpu] = await Promise.all(
    ['memory.max', 'memory.swap.max', 'pids.max', 'cpu.max'].map((file) =>
      readFile(join(directory, file), 'utf8')
    )
  );
  const [quota, period] = cpu.trim().split(' ').map(Number);
  if (
    !(Number(memory) > 0 && Number(memory) <= 4 * 1024 ** 3) ||
    swap.trim() !== '0' ||
    !(Number(tasks) > 0 && Number(tasks) <= 256) ||
    !(quota > 0 && period > 0 && quota / period <= 2)
  )
    throw Error('PILOT_RUNNER_CGROUP_LIMITS_REQUIRED');
}

function runSandbox(
  args: string[],
  input: string,
  limit: number,
  seconds: number
) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(rootlessKit, args, {
      detached: true,
      env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', NODE_ENV: 'production' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let failure = false;
    let bytes = 0;
    const chunks: Buffer[] = [];
    const terminate = () => {
      failure = true;
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          /* A process exiting concurrently is handled by close. */
        }
      }
    };
    const timer = setTimeout(terminate, seconds * 1000);
    const account = (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > limit) terminate();
    };
    child.stdout.on('data', (chunk: Buffer) => {
      account(chunk);
      if (!failure) chunks.push(chunk);
    });
    child.stderr.on('data', account);
    child.once('error', terminate);
    child.stdin.on('error', () => undefined);
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && !failure)
        resolve(Buffer.concat(chunks).toString('utf8'));
      else reject(Error('PILOT_SANDBOX_FAILED'));
    });
    child.stdin.end(input);
  });
}

export async function startBuilderPilotRunner(settings: {
  port: number;
  key: Uint8Array;
  toolchainDigest: string;
  pinFile: string;
}) {
  if (process.platform !== 'linux' || process.getuid?.() === 0)
    throw Error('PILOT_RUNNER_UNPRIVILEGED_LINUX_REQUIRED');
  await assertServiceCgroup();
  if (!/^\/opt\/baci-experience-[a-z0-9-]+\/pin\.json$/.test(settings.pinFile))
    throw Error('INVALID_RUNNER_PIN');
  for (const [path, sticky] of [
    ['/var', false],
    ['/var/tmp', true],
    [installationRoot, false],
    [`${installationRoot}/node24`, false],
    [`${installationRoot}/browser`, false],
    ['/usr', false],
    ['/usr/bin', false],
    [rootlessKit, false],
    ['/usr/local', false],
    ['/usr/local/bin', false],
    [runsc, false],
    ['/opt', false],
    [join(settings.pinFile, '..'), false],
    [settings.pinFile, false],
    ['/var/lib', false],
  ] as const)
    await assertRootOwned(path, sticky);
  const pin = pilotRunnerPin.parse(
    JSON.parse(await readFile(settings.pinFile, 'utf8'))
  );
  const [node24, browser, runscHash] = await Promise.all([
    inventoryInstallationTree(`${installationRoot}/node24/rootfs`),
    inventoryInstallationTree(`${installationRoot}/browser/rootfs`),
    fileDigest(runsc),
  ]);
  if (
    pin.toolchainDigest !== settings.toolchainDigest ||
    runscHash !== pin.runscDigest ||
    node24.digest !== pin.rootfs.node24 ||
    browser.digest !== pin.rootfs.browser
  )
    throw Error('PILOT_RUNNER_PIN_MISMATCH');
  for (const [program, root] of Object.values(entries)) {
    const file = await lstat(
      `${installationRoot}/${root}/rootfs/opt/experience/${program}`
    );
    if (!file.isFile() || file.uid !== 0 || (file.mode & 0o022) !== 0)
      throw Error('PILOT_RUNNER_ENTRY_UNAVAILABLE');
  }
  await assertPrivateDirectory(jobRoot);
  if ((await readdir(jobRoot)).length > 0)
    throw Error('PILOT_RUNNER_JOB_DIRECTORY_UNAVAILABLE');
  let running = false;
  let cleanupFailed = false;
  const handle = createRunnerHandler({
    key: settings.key,
    toolchainDigest: settings.toolchainDigest,
    execute(kind, payload) {
      const entry = entries[kind];
      if (!entry || running || cleanupFailed)
        throw Error('PILOT_RUNNER_UNAVAILABLE');
      const input = JSON.stringify(payload);
      if (Buffer.byteLength(input) > resolveRunnerInputLimit(kind))
        throw Error('PILOT_RUNNER_INPUT_BUDGET');
      const [program, root] = entry;
      const jobId = `baci-experience-${randomUUID()}`;
      const spec = makeOCISpec(
        `${installationRoot}/${root}/rootfs`,
        ['/usr/local/bin/node', `/opt/experience/${program}`],
        root === 'browser' ? 'capture' : 'build'
      );
      if (root === 'browser')
        spec.process.env.push(
          'HOME=/tmp',
          'PLAYWRIGHT_BROWSERS_PATH=/ms-playwright'
        );
      running = true;
      let bundle: string | undefined;
      const execute = async () => {
        bundle = await mkdtemp(join(jobRoot, 'job-'));
        await writeFile(join(bundle, 'config.json'), JSON.stringify(spec), {
          mode: 0o600,
        });
        const started = performance.now();
        const stdout = await runSandbox(
          [
            '--net=host',
            '--pidns',
            runsc,
            `--root=${join(bundle, 'runsc')}`,
            '--rootless=true',
            '--network=none',
            '--ignore-cgroups=true',
            '--file-access=exclusive',
            '--directfs=false',
            'run',
            `--bundle=${bundle}`,
            jobId,
          ],
          input,
          resolveRunnerOutputLimit(kind),
          root === 'browser' ? 45 : 60
        );
        const output: unknown = JSON.parse(stdout);
        if (!output || typeof output !== 'object' || Array.isArray(output))
          throw Error('PILOT_RUNNER_OUTPUT_INVALID');
        return {
          output,
          wallMs: Math.round(performance.now() - started),
          jobId,
        };
      };
      const cleanup = async () => {
        try {
          if (bundle) await rm(bundle, { recursive: true, force: true });
        } catch {
          cleanupFailed = true;
          throw Error('PILOT_RUNNER_CLEANUP_FAILED');
        } finally {
          running = false;
        }
      };
      return execute().finally(cleanup);
    },
  });
  // Retire signed requests from the previous process before opening ingress.
  await new Promise((resolve) => setTimeout(resolve, 91000));
  return startPilotLoopback({
    port: settings.port,
    paths: ['/v1/execute'],
    maxConcurrent: 4,
    handle,
  });
}

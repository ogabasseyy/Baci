import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRunnerExecutor } from '../../experience-runner/runner-transport';
import { startBuilderPilotRunner } from './runner';

const io = vi.hoisted(() => ({
  spawn: vi.fn(),
  lstat: vi.fn(),
  mkdtemp: vi.fn(),
  readdir: vi.fn(),
  readFile: vi.fn(),
  rm: vi.fn(),
  writeFile: vi.fn(),
  fileDigest: vi.fn(),
  inventoryInstallationTree: vi.fn(),
  assertPrivateDirectory: vi.fn(),
  listen:
    vi.fn<
      (settings: { handle(request: Request): Promise<Response> }) => Promise<{
        close(): Promise<void>;
      }>
    >(),
}));

vi.mock('node:child_process', () => ({ spawn: io.spawn }));
vi.mock('node:fs/promises', () => ({
  lstat: io.lstat,
  mkdtemp: io.mkdtemp,
  readdir: io.readdir,
  readFile: io.readFile,
  rm: io.rm,
  writeFile: io.writeFile,
}));
vi.mock('../../experience-runner/installation-inventory', () => ({
  fileDigest: io.fileDigest,
  inventoryInstallationTree: io.inventoryInstallationTree,
}));
vi.mock('../private-directory', () => ({
  assertPrivateDirectory: io.assertPrivateDirectory,
}));
vi.mock('./loopback', () => ({ startPilotLoopback: io.listen }));

const settings = {
  port: 18794,
  key: new Uint8Array(32).fill(12),
  toolchainDigest: 'a'.repeat(64),
  pinFile: '/opt/baci-experience-fixture/pin.json',
};
const jobs = '/var/lib/baci-builder-pilot/jobs';
const bundle = `${jobs}/job-fixture`;
const treeDigest = 'b'.repeat(64);
const runscDigest = 'c'.repeat(64);
const platform = Object.getOwnPropertyDescriptor(process, 'platform');

beforeEach(() => {
  vi.resetAllMocks();
  Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
  vi.spyOn(process, 'getuid').mockReturnValue(1234);
  io.lstat.mockResolvedValue({
    uid: 0,
    mode: 0o644,
    isFile: () => true,
    isSymbolicLink: () => false,
  });
  io.readdir.mockResolvedValue([]);
  io.mkdtemp.mockResolvedValue(bundle);
  io.fileDigest.mockResolvedValue(runscDigest);
  io.inventoryInstallationTree.mockResolvedValue({ digest: treeDigest });
  io.readFile.mockImplementation(async (path: string) => {
    if (path === settings.pinFile) {
      return JSON.stringify({
        format: 'baci.runner-installation-pin/v1',
        toolchainDigest: settings.toolchainDigest,
        rootfs: { node24: treeDigest, browser: treeDigest },
        runscDigest,
        versions: {
          compilerNode: 'v24.21.0',
          captureNode: 'v24.20.0',
          runsc: 'release-20261019.0',
        },
      });
    }
    switch (path.split('/').at(-1)) {
      case 'cgroup':
        return '0::/system.slice/baci-builder-pilot-runner.service\n';
      case 'memory.max':
        return '4294967296\n';
      case 'memory.swap.max':
        return '0\n';
      case 'pids.max':
        return '256\n';
      case 'cpu.max':
        return '200000 100000\n';
      default:
        throw Error('Unexpected fixture path');
    }
  });
  io.listen.mockResolvedValue({ close: async () => undefined });
});

afterEach(() => {
  if (platform) Object.defineProperty(process, 'platform', platform);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function mockSandbox(stdout: string, code = 0) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
  const stdin = vi.spyOn(child.stdin, 'end').mockImplementation(() => {
    queueMicrotask(() => {
      child.stdout.write(Buffer.from(stdout));
      child.emit('close', code);
    });
    return child.stdin;
  });
  io.spawn.mockReturnValueOnce(child);
  return stdin;
}

async function start() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const runner = startBuilderPilotRunner(settings);
  await vi.advanceTimersByTimeAsync(90_999);
  expect(io.listen).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await runner;
  vi.useRealTimers();
  const listener = io.listen.mock.calls[0]?.[0];
  if (!listener) throw Error('Runner listener did not start');
  return createRunnerExecutor({
    endpoint: 'https://runner.fixture.test/v1/execute',
    key: settings.key,
    toolchainDigest: settings.toolchainDigest,
    fetch: async (url, init) => listener.handle(new Request(url, init)),
  });
}

it('accepts a signed build, writes the fixed offline OCI spec, and removes the bundle', async () => {
  const stdin = mockSandbox('{"compiled":true}');
  const run = await start();
  const payload = { id: 'synthetic-build' };
  await expect(run('storefront-worker-build', payload)).resolves.toMatchObject({
    output: { compiled: true },
  });
  expect(io.assertPrivateDirectory).toHaveBeenCalledWith(jobs);
  expect(stdin).toHaveBeenCalledWith(JSON.stringify(payload));
  expect(io.writeFile).toHaveBeenCalledWith(
    `${bundle}/config.json`,
    expect.any(String),
    { mode: 0o600 }
  );
  expect(JSON.parse(io.writeFile.mock.calls[0]?.[1])).toMatchObject({
    root: {
      path: '/var/tmp/baci-experience-builder-pilot/node24/rootfs',
      readonly: true,
    },
    process: {
      args: [
        '/usr/local/bin/node',
        '/opt/experience/storefront-worker-build.mjs',
      ],
      noNewPrivileges: true,
    },
  });
  expect(io.spawn).toHaveBeenCalledWith(
    '/usr/bin/rootlesskit',
    expect.arrayContaining([
      '--pidns',
      '--rootless=true',
      '--network=none',
      `--bundle=${bundle}`,
    ]),
    expect.objectContaining({ detached: true })
  );
  expect(io.rm).toHaveBeenCalledWith(bundle, { recursive: true, force: true });
});

it('cleans up after sandbox failure and accepts a later capture', async () => {
  mockSandbox('', 1);
  mockSandbox('{"captured":true}');
  const run = await start();
  await expect(run('prerender-build', {})).rejects.toThrow(
    'RUNNER_UNAVAILABLE'
  );
  expect(io.rm).toHaveBeenCalledTimes(1);
  await expect(run('capture', {})).resolves.toMatchObject({
    output: { captured: true },
  });
  expect(JSON.parse(io.writeFile.mock.calls[1]?.[1])).toMatchObject({
    root: {
      path: '/var/tmp/baci-experience-builder-pilot/browser/rootfs',
    },
    process: {
      env: expect.arrayContaining([
        'HOME=/tmp',
        'PLAYWRIGHT_BROWSERS_PATH=/ms-playwright',
      ]),
    },
  });
  expect(io.rm).toHaveBeenCalledTimes(2);
});

it('refuses further jobs after failing to remove a bundle', async () => {
  mockSandbox('{"compiled":true}');
  io.rm.mockRejectedValueOnce(Error('Fixture cleanup failure'));
  const run = await start();
  await expect(run('storefront-worker-build', {})).rejects.toThrow(
    'RUNNER_UNAVAILABLE'
  );
  await expect(run('capture', {})).rejects.toThrow('RUNNER_UNAVAILABLE');
  expect(io.spawn).toHaveBeenCalledTimes(1);
});

it('rejects a mismatched toolchain and a dirty job root before listening', async () => {
  io.fileDigest.mockResolvedValueOnce('d'.repeat(64));
  await expect(startBuilderPilotRunner(settings)).rejects.toThrow(
    'PILOT_RUNNER_PIN_MISMATCH'
  );
  io.readdir.mockResolvedValueOnce(['leftover-job']);
  await expect(startBuilderPilotRunner(settings)).rejects.toThrow(
    'PILOT_RUNNER_JOB_DIRECTORY_UNAVAILABLE'
  );
  expect(io.listen).not.toHaveBeenCalled();
});

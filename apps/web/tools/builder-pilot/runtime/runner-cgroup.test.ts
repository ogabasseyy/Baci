import { beforeEach, expect, it, vi } from 'vitest';
import { initializeRunnerCgroups } from './runner-cgroup';

const io = vi.hoisted(() => ({
  mkdir: vi.fn(),
  readFile: vi.fn(),
  rmdir: vi.fn(),
  sleep: vi.fn(async () => {}),
  writeFile: vi.fn(),
}));

vi.mock('node:fs/promises', () => io);
vi.mock('node:timers/promises', () => ({ setTimeout: io.sleep }));

const parent = '/sys/fs/cgroup/system.slice/baci-builder-pilot-runner.service';
const jobId = 'baci-experience-58eb5ea5-c44d-4be6-8c31-698b92c0571e';
const job = `${parent}/${jobId}`;

beforeEach(() => {
  vi.resetAllMocks();
  io.readFile.mockImplementation((path: string) => {
    const values: Record<string, string> = {
      '/proc/self/cgroup':
        '0::/system.slice/baci-builder-pilot-runner.service/manager\n',
      [`${parent}/memory.max`]: '4294967296\n',
      [`${parent}/memory.swap.max`]: '0\n',
      [`${parent}/cpu.max`]: '200000 100000\n',
      [`${parent}/pids.max`]: '256\n',
      [`${parent}/cgroup.subtree_control`]: 'cpu memory pids\n',
      [`${job}/cgroup.events`]: 'populated 0\nfrozen 0\n',
    };
    return Promise.resolve(values[path]);
  });
});

it('requires the service manager subgroup before configuring delegation', async () => {
  io.readFile.mockResolvedValueOnce(
    '0::/system.slice/baci-builder-pilot-runner.service\n'
  );
  await expect(initializeRunnerCgroups()).rejects.toThrow(
    'PILOT_RUNNER_CGROUP_REQUIRED'
  );
  expect(io.writeFile).not.toHaveBeenCalled();
});

it('rejects a service that does not delegate every required controller', async () => {
  const read = io.readFile.getMockImplementation();
  io.readFile.mockImplementation((path: string) =>
    path.endsWith('/cgroup.subtree_control')
      ? Promise.resolve('cpu pids')
      : read?.(path)
  );
  await expect(initializeRunnerCgroups()).rejects.toThrow(
    'PILOT_RUNNER_CGROUP_DELEGATION_REQUIRED'
  );
  expect(io.mkdir).not.toHaveBeenCalled();
});

it('kills and removes only the empty job cgroup', async () => {
  const manager = await initializeRunnerCgroups();
  const scope = await manager.create(jobId);
  await scope.close();
  expect(io.mkdir).toHaveBeenCalledExactlyOnceWith(job, { mode: 0o700 });
  expect(io.writeFile).toHaveBeenCalledWith(`${job}/cgroup.kill`, '1\n');
  expect(io.rmdir).toHaveBeenCalledExactlyOnceWith(job);
  await expect(manager.create('../manager')).rejects.toThrow(
    'INVALID_PILOT_RUNNER_JOB'
  );
  expect(io.mkdir).toHaveBeenCalledOnce();
});

it('waits for delayed sandbox teardown and retries a transient cgroup removal', async () => {
  const read = io.readFile.getMockImplementation();
  let eventReads = 0;
  io.readFile.mockImplementation((path: string) => {
    if (path === `${job}/cgroup.events`)
      return Promise.resolve(
        ++eventReads <= 12 ? 'populated 1\n' : 'populated 0\n'
      );
    return read?.(path);
  });
  io.rmdir.mockRejectedValueOnce(
    Object.assign(Error('cgroup still settling'), { code: 'EBUSY' })
  );

  const scope = await (await initializeRunnerCgroups()).create(jobId);
  await scope.close();

  expect(eventReads).toBe(14);
  expect(io.rmdir).toHaveBeenCalledTimes(2);
  expect(io.sleep).toHaveBeenCalledWith(100);
});

it('fails closed after a bounded persistent cgroup cleanup failure', async () => {
  const read = io.readFile.getMockImplementation();
  io.readFile.mockImplementation((path: string) =>
    path === `${job}/cgroup.events`
      ? Promise.resolve('populated 1\n')
      : read?.(path)
  );
  const scope = await (await initializeRunnerCgroups()).create(jobId);
  await expect(scope.close()).rejects.toThrow(
    'PILOT_RUNNER_CGROUP_CLEANUP_FAILED'
  );
  expect(io.sleep).toHaveBeenCalledTimes(99);
  expect(io.rmdir).not.toHaveBeenCalled();
});

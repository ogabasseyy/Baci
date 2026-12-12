import { mkdir, readFile, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { makeOCISpec } from '../../experience-runner/oci-policy';

type RunnerLimits = ReturnType<typeof makeOCISpec>['linux']['resources'];

export async function initializeRunnerCgroups() {
  const membership = (await readFile('/proc/self/cgroup', 'utf8')).trim();
  const scope =
    /^0::(\/system\.slice\/baci-builder-pilot-runner\.service)\/manager$/.exec(
      membership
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

  await writeFile(
    join(directory, 'cgroup.subtree_control'),
    '+cpu +memory +pids\n'
  );
  const controllers = (
    await readFile(join(directory, 'cgroup.subtree_control'), 'utf8')
  )
    .trim()
    .split(/\s+/);
  if (
    !['cpu', 'memory', 'pids'].every((controller) =>
      controllers.includes(controller)
    )
  )
    throw Error('PILOT_RUNNER_CGROUP_DELEGATION_REQUIRED');

  return {
    async create(jobId: string) {
      if (!/^baci-experience-[a-f0-9-]{36}$/.test(jobId))
        throw Error('INVALID_PILOT_RUNNER_JOB');
      const path = join(directory, jobId);
      await mkdir(path, { mode: 0o700 });
      return {
        path,
        async setLimits(limits: RunnerLimits) {
          const controls = {
            'cpu.max': `${limits.cpu.quota} ${limits.cpu.period}`,
            'memory.max': String(limits.memory.limit),
            'memory.swap.max': '0',
            'memory.oom.group': '1',
            'pids.max': String(limits.pids.limit),
          };
          for (const [file, value] of Object.entries(controls)) {
            const control = join(path, file);
            await writeFile(control, `${value}\n`);
            if ((await readFile(control, 'utf8')).trim() !== value)
              throw Error('PILOT_RUNNER_JOB_LIMITS_REQUIRED');
          }
        },
        async close() {
          await writeFile(join(path, 'cgroup.kill'), '1\n');
          // Chromium and runsc can need several seconds to leave the delegated
          // cgroup. Stay below systemd's 30-second service stop budget.
          for (let attempt = 0; attempt < 100; attempt++) {
            const events = await readFile(join(path, 'cgroup.events'), 'utf8');
            if (/^populated 0$/m.test(events)) {
              try {
                await rmdir(path);
                return;
              } catch (error) {
                const code = (error as NodeJS.ErrnoException).code;
                if (code !== 'EBUSY' && code !== 'ENOTEMPTY')
                  throw Error('PILOT_RUNNER_CGROUP_CLEANUP_FAILED');
              }
            }
            if (attempt < 99) await sleep(100);
          }
          throw Error('PILOT_RUNNER_CGROUP_CLEANUP_FAILED');
        },
      };
    },
  };
}

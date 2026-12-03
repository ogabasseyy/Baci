import { expect, it, vi } from 'vitest';
import { createDirectOCITransport, createLinuxRunner } from './linux-runner';
import { runLocalQualification } from './local-oci-executor';

it('maps fixed OCI commands to noninteractive Linux execution, retaining isolation and cleanup', async () => {
  const command = vi.fn(async (_program: string, args: string[]) =>
    args.includes('run') ? '{"status":"synthetic"}' : ''
  );
  const result = await runLocalQualification(
    'compile',
    { source: 'synthetic' },
    createDirectOCITransport(command)
  );
  expect(result.output).toEqual({ status: 'synthetic' });
  const run = command.mock.calls.find(([, args]) => args.includes('run'));
  expect(run?.[0]).toBe('/usr/bin/sudo');
  expect(run?.[1]).toContain('--network=none');
  expect(run?.[1][0]).toBe('-n');
  expect(command.mock.calls.some(([, args]) => args.includes('delete'))).toBe(
    true
  );
  expect(
    command.mock.calls.every(([program]) => program === '/usr/bin/sudo')
  ).toBe(true);
});
it.each([
  ['compile', 16],
  ['storefront-worker-build', 98],
] as const)('preserves the %s subprocess output budget', async (kind, limitMiB) => {
  const command = vi.fn(
    async (
      _program: string,
      args: string[],
      _input: string | undefined,
      _timeoutMs: number,
      _limitBytes?: number
    ) => (args.includes('run') ? '{"status":"synthetic"}' : '')
  );
  await runLocalQualification(
    kind,
    { source: 'synthetic' },
    createDirectOCITransport(command)
  );
  const run = command.mock.calls.find(([, args]) => args.includes('run'));
  expect(run?.[4]).toBe(limitMiB * 1024 * 1024);
});
it('refuses arbitrary host commands and refuses native startup on non-Linux machines', async () => {
  const command = vi.fn();
  await expect(
    createDirectOCITransport(command)(['ssh', '--', 'sudo', 'sh', '-c', 'bad'])
  ).rejects.toThrow('INVALID_RUNNER_COMMAND');
  expect(command).not.toHaveBeenCalled();
  if (process.platform !== 'linux') {
    const verifyInstallation = vi.fn();
    await expect(
      createLinuxRunner({
        key: new Uint8Array(32),
        toolchainDigest: 'a'.repeat(64),
        verifyInstallation,
      })
    ).rejects.toThrow('LINUX_RUNNER_REQUIRED');
    expect(verifyInstallation).not.toHaveBeenCalled();
  }
});

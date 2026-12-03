import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  type LocalTransport,
  outputBudgetExceeded,
  runLocalQualification,
} from './local-oci-executor';
import { createRunnerHandler } from './runner-transport';

const exec = promisify(execFile);
export type LinuxRunnerCommand = (
  program: string,
  args: string[],
  input: string | undefined,
  timeoutMs: number,
  maxOutputBytes?: number
) => Promise<string>;
const runCommand: LinuxRunnerCommand = async (
  program,
  args,
  input,
  timeoutMs,
  maxOutputBytes = 16 * 1024 * 1024
) => {
  const child = exec(program, args, {
    timeout: timeoutMs,
    maxBuffer: maxOutputBytes,
    encoding: 'utf8',
    env: { PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8' },
  });
  const exceeds = outputBudgetExceeded(maxOutputBytes);
  let overflow = false;
  const account = (chunk: Buffer | string) => {
    if (exceeds(chunk)) {
      overflow = true;
      child.child.stdout?.destroy();
      child.child.stderr?.destroy();
      child.child.kill('SIGKILL');
    }
  };
  child.child.stdout?.on('data', account);
  child.child.stderr?.on('data', account);
  child.child.stdin?.on('error', () => undefined);
  child.child.stdin?.end(input);
  try {
    const result = await child;
    if (overflow) throw Error('RUNNER_OUTPUT_BUDGET');
    return result.stdout;
  } catch {
    throw Error(overflow ? 'RUNNER_OUTPUT_BUDGET' : 'RUNNER_EXECUTION_FAILED');
  }
};

/** Reuse the exact reviewed OCI spec, fixed programs, budgets and cleanup. Only
 * replace Colima's trusted SSH hop with a direct Linux command; no shell or
 * caller-selected executable, image, mount or environment is introduced. */
export function createDirectOCITransport(
  command: LinuxRunnerCommand = runCommand
): LocalTransport {
  return async (args, input, timeoutMs, maxOutputBytes) => {
    if (
      args[0] !== 'ssh' ||
      args[1] !== '--' ||
      args[2] !== 'sudo' ||
      !['python3', '/usr/local/bin/runsc'].includes(args[3])
    )
      throw Error('INVALID_RUNNER_COMMAND');
    return await command(
      '/usr/bin/sudo',
      ['-n', ...args.slice(3)],
      input,
      timeoutMs ?? 10000,
      maxOutputBytes
    );
  };
}

/** No daemon/provisioning side effects. The owner supplies a verified immutable
 * installation receipt for the existing fixed rootfs layout before HTTP ingress
 * is exposed. A missing/mismatched receipt cannot silently use a local fallback. */
export async function createLinuxRunner(config: {
  key: Uint8Array;
  toolchainDigest: string;
  verifyInstallation(): Promise<{ toolchainDigest: string }>;
}) {
  if (process.platform !== 'linux') throw Error('LINUX_RUNNER_REQUIRED');
  const installed = await config.verifyInstallation();
  if (installed.toolchainDigest !== config.toolchainDigest)
    throw Error('TOOLCHAIN_MISMATCH');
  const transport = createDirectOCITransport();
  return createRunnerHandler({
    key: config.key,
    toolchainDigest: config.toolchainDigest,
    execute: (kind, payload) => runLocalQualification(kind, payload, transport),
  });
}

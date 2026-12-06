import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { runProvisionFromEnv } from './run-provision';

const here = dirname(fileURLToPath(import.meta.url));

describe('runProvisionFromEnv', () => {
  it('forwards trimmed CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to provisioner', async () => {
    const runner = vi.fn().mockResolvedValue({
      accountId: '17f9bcc57406cccc35f867a0545fa5ed',
      r2Bucket: 'exists',
      namespaces: {
        'baci-storefront-preview': 'exists',
        'baci-storefront-prod': 'exists',
      },
    });
    const res = await runProvisionFromEnv(
      {
        CLOUDFLARE_ACCOUNT_ID: ' 17f9bcc57406cccc35f867a0545fa5ed ',
        CLOUDFLARE_API_TOKEN: ' token-xyz ',
      },
      runner
    );
    expect(runner).toHaveBeenCalledWith({
      accountId: '17f9bcc57406cccc35f867a0545fa5ed',
      apiToken: 'token-xyz',
    });
    expect(res.r2Bucket).toBe('exists');
  });

  it('resolves native Node ESM imports under --experimental-strip-types', () => {
    let exitStatus = 0;
    let stderr = '';
    try {
      execFileSync(
        process.execPath,
        ['--experimental-strip-types', join(here, 'run-provision.ts')],
        {
          env: { PATH: process.env.PATH ?? '' },
          encoding: 'utf8',
          stdio: 'pipe',
        }
      );
    } catch (err: unknown) {
      const e = err as { status?: number; stderr?: string };
      exitStatus = e.status ?? 0;
      stderr = String(e.stderr ?? '');
    }
    expect(exitStatus).toBe(1);
    expect(stderr).toContain('Invalid 32-char hex Cloudflare accountId');
  });
});

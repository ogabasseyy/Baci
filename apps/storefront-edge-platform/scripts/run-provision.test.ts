import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { parseRedactedPsqlConnection } from './exec-psql-with-db-url';
import { runProvisionFromEnv } from './run-provision';

const here = dirname(fileURLToPath(import.meta.url));

describe('runProvisionFromEnv', () => {
  it('validates SUPABASE_URL against Outbound allowlist before provisioning and rejects non-Supabase hosts without remote writes', async () => {
    const runner = vi.fn().mockResolvedValue({
      accountId: '17f9bcc57406cccc35f867a0545fa5ed',
      r2Bucket: 'exists',
      namespaces: {
        'baci-storefront-preview': 'exists',
        'baci-storefront-prod': 'exists',
      },
    });
    await expect(
      runProvisionFromEnv(
        {
          CLOUDFLARE_ACCOUNT_ID: '17f9bcc57406cccc35f867a0545fa5ed',
          CLOUDFLARE_API_TOKEN: 'token-xyz',
          SUPABASE_URL: 'https://custom-db.usebaci.com',
        },
        runner
      )
    ).rejects.toThrow('INVALID_SUPABASE_URL');
    expect(runner).not.toHaveBeenCalled();

    await expect(
      runProvisionFromEnv(
        {
          CLOUDFLARE_ACCOUNT_ID: '17f9bcc57406cccc35f867a0545fa5ed',
          CLOUDFLARE_API_TOKEN: 'token-xyz',
          SUPABASE_URL: '',
        },
        runner
      )
    ).rejects.toThrow('INVALID_SUPABASE_URL');
    await expect(
      runProvisionFromEnv(
        {
          CLOUDFLARE_ACCOUNT_ID: '17f9bcc57406cccc35f867a0545fa5ed',
          CLOUDFLARE_API_TOKEN: 'token-xyz',
        },
        runner
      )
    ).rejects.toThrow('INVALID_SUPABASE_URL');
    expect(runner).not.toHaveBeenCalled();

    const res = await runProvisionFromEnv(
      {
        CLOUDFLARE_ACCOUNT_ID: ' 17f9bcc57406cccc35f867a0545fa5ed ',
        CLOUDFLARE_API_TOKEN: ' token-xyz ',
        SUPABASE_URL: ' https://orbit-prod.supabase.co ',
      },
      runner
    );
    expect(runner).toHaveBeenCalledWith({
      accountId: '17f9bcc57406cccc35f867a0545fa5ed',
      apiToken: 'token-xyz',
    });
    expect(res.r2Bucket).toBe('exists');

    const workflowYaml = readFileSync(
      join(here, '../../../.github/workflows/deploy-storefront-edge.yml'),
      'utf8'
    );
    expect(workflowYaml).toContain(
      'node --experimental-strip-types apps/storefront-edge-platform/scripts/print-canonical-supabase-url.ts'
    );
    expect(workflowYaml).toContain(
      'SUPABASE_URL: ${{ secrets.NEXT_PUBLIC_SUPABASE_URL }}'
    );
    expect(workflowYaml).toContain(
      'COPY _baci_broker_secret_in (token_b64, retain_previous) FROM STDIN;'
    );
    expect(workflowYaml).toContain(
      'node --experimental-strip-types apps/storefront-edge-platform/scripts/exec-psql-with-db-url.ts --'
    );
    expect(workflowYaml).toContain('pull_request:');
    expect(workflowYaml).toContain(
      "if: github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && github.event.inputs.mode == 'deploy'"
    );
    expect(workflowYaml).not.toContain('psql "${SUPABASE_DB_URL}"');
    expect(workflowYaml).not.toContain('bootstrap-wfp-audit-secret.sql');

    const redacted = parseRedactedPsqlConnection(
      'postgresql://postgres.proj:p%40ss%23w0rd%3A1@aws-0-eu-west-1.pooler.supabase.com:6543/postgres?sslmode=require'
    );
    expect(redacted).toEqual({
      redactedUri:
        'postgresql://postgres.proj@aws-0-eu-west-1.pooler.supabase.com:6543/postgres?sslmode=require',
      pgPassword: 'p@ss#w0rd:1',
    });
    expect(() =>
      parseRedactedPsqlConnection('https://not-postgres.example/db')
    ).toThrow('Invalid SUPABASE_DB_URL');
  });

  it('executes the exact deploy workflow print-canonical-supabase-url.ts command for valid and invalid URLs', () => {
    const repoRoot = join(here, '../../..');
    const scriptRel =
      'apps/storefront-edge-platform/scripts/print-canonical-supabase-url.ts';
    const canonical = execFileSync(
      process.execPath,
      ['--experimental-strip-types', scriptRel],
      {
        cwd: repoRoot,
        env: {
          PATH: process.env.PATH ?? '',
          SUPABASE_URL: ' https://orbit-prod.supabase.co/ ',
        },
        encoding: 'utf8',
        stdio: 'pipe',
      }
    );
    expect(canonical).toBe('https://orbit-prod.supabase.co');

    let badStatus = 0;
    let badStderr = '';
    try {
      execFileSync(process.execPath, ['--experimental-strip-types', scriptRel], {
        cwd: repoRoot,
        env: {
          PATH: process.env.PATH ?? '',
          SUPABASE_URL: 'https://custom-db.usebaci.com',
        },
        encoding: 'utf8',
        stdio: 'pipe',
      });
    } catch (err: unknown) {
      const e = err as { status?: number; stderr?: string };
      badStatus = e.status ?? 0;
      badStderr = String(e.stderr ?? '');
    }
    expect(badStatus).toBe(1);
    expect(badStderr).toContain('INVALID_SUPABASE_URL');
  });

  it('resolves native Node ESM imports under --experimental-strip-types', () => {
    let exitStatus = 0;
    let stderr = '';
    try {
      execFileSync(
        process.execPath,
        ['--experimental-strip-types', join(here, 'run-provision.ts')],
        {
          env: {
            PATH: process.env.PATH ?? '',
            SUPABASE_URL: 'https://orbit-prod.supabase.co',
          },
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

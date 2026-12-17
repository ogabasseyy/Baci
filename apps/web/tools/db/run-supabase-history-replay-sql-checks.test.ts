import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runSupabaseHistoryReplay } from './run-supabase-history-replay';
import { createSupabaseReplayRuntimeFixture } from './run-supabase-history-replay-test-runtime';

const PROOF = 'supabase/tests/jumia_preflight_connection_proof.sql';
const NOTIFICATION = 'supabase/tests/jumia_native_oauth_order_notification.sql';
const ORDINARY = 'supabase/tests/jumia_native_oauth_order_finish.sql';
const SAME_BASENAME = `supabase/migrations/tests/${path.basename(PROOF)}`;

function setup() {
  const fixture = createSupabaseReplayRuntimeFixture();
  const stages: string[] = [];
  const checks: {
    guard?: string;
    host?: string;
    path: string;
    user?: string;
  }[] = [];
  const fileUsers: string[] = [];
  const control = {
    adminRejected: false,
    badResources: false,
    dockerPorts: '0.0.0.0:41001\n[::]:41001\n',
    portAfterOrdinary: 0,
    statusHost: '127.0.0.1',
  };
  let attestations = 0;
  fixture.deps.assertResources = vi.fn(() => {
    attestations += 1;
    stages.push('attest resources');
    if (control.badResources && attestations > 1) {
      throw new Error('Replay resources mismatch');
    }
  });
  const command = fixture.deps.createCommand;
  fixture.deps.createCommand = (root) => {
    const run = command(root);
    return async (bin, args, options) => {
      if (bin === 'docker' && args[0] === 'port') {
        expect(args[1]).toMatch(/^supabase_db_baci_replay_/);
        expect(args[2]).toBe('5432/tcp');
        stages.push('attest published port');
        return { stderr: '', stdout: control.dockerPorts };
      }
      if (path.basename(bin) === 'psql') {
        expect(options?.env?.PGPORT).toBe('41001');
        fileUsers.push(options?.env?.PGUSER ?? 'missing');
        const sqlPath = args[args.indexOf('-f') + 1];
        if (args.includes('-f') && sqlPath?.startsWith(fixture.root)) {
          const relative = path.relative(fixture.root, sqlPath);
          checks.push({
            guard: args.includes('-c')
              ? args[args.indexOf('-c') + 1]
              : undefined,
            host: options?.env?.PGHOST,
            path: relative,
            user: options?.env?.PGUSER,
          });
          stages.push(`execute ${relative}`);
          if (relative === ORDINARY && control.portAfterOrdinary) {
            control.dockerPorts = `0.0.0.0:${control.portAfterOrdinary}\n`;
          }
          if (
            control.adminRejected &&
            options?.env?.PGUSER === 'supabase_admin'
          ) {
            throw new Error(
              'psql failed: non-zero-exit (line=1,sqlstate=42501)'
            );
          }
        }
      }
      const result = await run(bin, args, options);
      if (bin === 'supabase' && args[0] === 'status') {
        return {
          ...result,
          stdout: result.stdout.replace(
            '@127.0.0.1:',
            `@${control.statusHost}:`
          ),
        };
      }
      return result;
    };
  };
  return { ...fixture, stages, checks, fileUsers, control };
}

describe('owned replay fixture session identity', () => {
  it.each([
    'jumia_create_claim.sql',
    'jumia_create_settlement.sql',
    'jumia_product_update_requests.sql',
  ])('isolates the %s role-switch fixture from same-name suites', async (name) => {
    const fixture = setup();
    const sqlChecks = [
      `supabase/tests/${name}`,
      `supabase/tests/other/${name}`,
    ];
    await runSupabaseHistoryReplay(
      { ...fixture.replayOptions(), sqlChecks },
      fixture.deps
    );
    expect(fixture.checks.map((check) => check.user)).toEqual([
      'supabase_admin',
      'postgres',
    ]);
  });

  it('uses the verified fixture admin only for the exact role-switch suites', async () => {
    const fixture = setup();
    const sqlChecks = [ORDINARY, PROOF, SAME_BASENAME, NOTIFICATION];
    const receipt = await runSupabaseHistoryReplay(
      { ...fixture.replayOptions(), sqlChecks },
      fixture.deps
    );

    expect(receipt.sqlChecks).toEqual(sqlChecks);
    expect(fixture.stages).toEqual([
      'attest resources',
      `execute ${ORDINARY}`,
      'attest resources',
      'attest published port',
      `execute ${PROOF}`,
      `execute ${SAME_BASENAME}`,
      'attest resources',
      'attest published port',
      `execute ${NOTIFICATION}`,
    ]);
    expect(
      fixture.checks.map(({ path: check, user }) => [check, user])
    ).toEqual([
      [ORDINARY, 'postgres'],
      [PROOF, 'supabase_admin'],
      [SAME_BASENAME, 'postgres'],
      [NOTIFICATION, 'supabase_admin'],
    ]);
    expect(
      fixture.fileUsers.filter((role) => role === 'supabase_admin')
    ).toHaveLength(2);
    for (const check of fixture.checks.filter(
      ({ user }) => user === 'supabase_admin'
    )) {
      expect(check.guard).toContain('session_user');
      expect(check.guard).toContain('rolsuper');
      expect(check.guard).toContain('170006');
    }
  });

  it.each([
    ['localhost', 'localhost'],
    ['127.0.0.13', '127.0.0.13'],
    ['[::1]', '::1'],
  ])('never uses a status URL host alias (%s) for the fixture admin', async (statusHost, ordinaryHost) => {
    const fixture = setup();
    fixture.control.statusHost = statusHost;
    fixture.control.dockerPorts = '127.0.0.1:41001\n';
    await runSupabaseHistoryReplay(
      { ...fixture.replayOptions(), sqlChecks: [PROOF, ORDINARY] },
      fixture.deps
    );

    expect(fixture.checks.map(({ user, host }) => [user, host])).toEqual([
      ['supabase_admin', '127.0.0.1'],
      ['postgres', ordinaryHost],
    ]);
  });

  it('fails before the second privileged connection if its port changed after an ordinary check', async () => {
    const fixture = setup();
    fixture.control.portAfterOrdinary = 41002;
    const failure: unknown = await runSupabaseHistoryReplay(
      {
        ...fixture.replayOptions(),
        sqlChecks: [PROOF, ORDINARY, NOTIFICATION],
      },
      fixture.deps
    ).then(
      () => null,
      (error: unknown) => error
    );

    expect(failure).toMatchObject({
      message: 'Replay SQL-check fixture port mismatch',
    });
    expect(fixture.stages).toEqual([
      'attest resources',
      'attest resources',
      'attest published port',
      `execute ${PROOF}`,
      `execute ${ORDINARY}`,
      'attest resources',
      'attest published port',
    ]);
    expect(
      fixture.checks.map(({ path: check, user }) => [check, user])
    ).toEqual([
      [PROOF, 'supabase_admin'],
      [ORDINARY, 'postgres'],
    ]);
    expect(fixture.removed).toEqual([fixture.workdir]);
  });

  it('does not use the fixture connection when ownership attestation fails', async () => {
    const fixture = setup();
    fixture.control.badResources = true;
    await expect(
      runSupabaseHistoryReplay(
        { ...fixture.replayOptions(), sqlChecks: [PROOF] },
        fixture.deps
      )
    ).rejects.toThrow('Replay resources mismatch');
    expect(fixture.checks).toEqual([]);
    expect(fixture.fileUsers).not.toContain('supabase_admin');
    expect(fixture.removed).toEqual([fixture.workdir]);
  });

  it('does not use the fixture connection if the Docker port does not match', async () => {
    const fixture = setup();
    fixture.control.dockerPorts = '0.0.0.0:41001\n[::]:41002\n';
    await expect(
      runSupabaseHistoryReplay(
        { ...fixture.replayOptions(), sqlChecks: [PROOF] },
        fixture.deps
      )
    ).rejects.toThrow('Replay SQL-check fixture port mismatch');
    expect(fixture.checks).toEqual([]);
    expect(fixture.fileUsers).not.toContain('supabase_admin');
  });

  it('does not retry as the ordinary owner or skip a rejected fixture session', async () => {
    const fixture = setup();
    fixture.control.adminRejected = true;
    await expect(
      runSupabaseHistoryReplay(
        { ...fixture.replayOptions(), sqlChecks: [PROOF, ORDINARY] },
        fixture.deps
      )
    ).rejects.toThrow(
      'Replay SQL check failed at ordinal 1: non-zero-exit (line=1,sqlstate=42501)'
    );
    expect(fixture.checks.map(({ user }) => user)).toEqual(['supabase_admin']);
    expect(fixture.removed).toEqual([fixture.workdir]);
  });
});

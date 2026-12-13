import { describe, expect, it, vi } from 'vitest';
import { initializeVerifierDatabaseSession } from './verifier-database-session';

function recycledSession({
  role = 'baci_experience_verifier',
  lockTimeout = 1000,
} = {}) {
  const query = vi
    .fn()
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({
      rows: [
        {
          login: 'baci_experience_verifier_login',
          role,
          unsafe: false,
          target_unsafe: false,
          target_memberships: false,
          authenticated_member: false,
          verifier_member: true,
          extra_memberships: false,
        },
      ],
    })
    .mockResolvedValueOnce({
      rows: [{ statement_timeout_ms: 2000, lock_timeout_ms: lockTimeout }],
    });
  return { query };
}

describe('verifier database checkout initialization', () => {
  it('sets the role and deadlines before checking both on each connection', async () => {
    for (const client of [recycledSession(), recycledSession()]) {
      await initializeVerifierDatabaseSession(client);
      expect(client.query.mock.calls).toEqual([
        ['SET ROLE baci_experience_verifier'],
        ["SET statement_timeout = '2s'"],
        ["SET lock_timeout = '1s'"],
        [expect.stringContaining('session_user AS login')],
        [expect.stringContaining('statement_timeout_ms')],
      ]);
    }
  });

  it('rejects a connection that leaves the wrong role active', async () => {
    const client = recycledSession({ role: 'baci_experience_verifier_login' });
    await expect(initializeVerifierDatabaseSession(client)).rejects.toThrow(
      'UNSAFE_VERIFIER_DATABASE_SESSION'
    );
    expect(client.query).toHaveBeenCalledTimes(4);
  });

  it('rejects a connection that leaves the lock timeout unbounded', async () => {
    await expect(
      initializeVerifierDatabaseSession(recycledSession({ lockTimeout: 0 }))
    ).rejects.toThrow('UNBOUNDED_VERIFIER_DATABASE_SESSION');
  });
});

import { expect, it, vi } from 'vitest';
import { verifyVerifierDatabaseRole } from './verifier-database-role';

it('admits only the dedicated nonprivileged verifier role', async () => {
  const query = vi.fn().mockResolvedValue({
    rows: [
      {
        login: 'baci_experience_verifier_login',
        role: 'baci_experience_verifier',
        unsafe: false,
        target_unsafe: false,
        target_memberships: false,
        authenticated_member: false,
        verifier_member: true,
        extra_memberships: false,
      },
    ],
  });
  await expect(verifyVerifierDatabaseRole({ query })).resolves.toBeUndefined();
  expect(query).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining('session_user AS login')
  );
  query.mockResolvedValueOnce({ rows: [{ role: 'authenticated' }] });
  await expect(verifyVerifierDatabaseRole({ query })).rejects.toThrow(
    'UNSAFE_VERIFIER_DATABASE_SESSION'
  );
});

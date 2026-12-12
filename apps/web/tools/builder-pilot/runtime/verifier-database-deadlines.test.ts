import { expect, it } from 'vitest';
import { verifierDatabaseDeadlines } from './verifier-database-deadlines';

it('bounds verifier connection, statement, lock and query waits', () => {
  expect(verifierDatabaseDeadlines).toEqual({
    connectionTimeoutMillis: 3000,
    statement_timeout: 2000,
    lock_timeout: 1000,
    query_timeout: 3000,
  });
});

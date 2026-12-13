import { expect, it } from 'vitest';
import { authDatabaseDeadlines } from './auth-database-deadlines';

it('bounds broker SQL while leaving a client-side query margin', () => {
  expect(authDatabaseDeadlines).toEqual({
    statement_timeout: 2000,
    lock_timeout: 1000,
    query_timeout: 3000,
  });
  expect(authDatabaseDeadlines.lock_timeout).toBeLessThan(
    authDatabaseDeadlines.statement_timeout
  );
  expect(authDatabaseDeadlines.statement_timeout).toBeLessThan(
    authDatabaseDeadlines.query_timeout
  );
});

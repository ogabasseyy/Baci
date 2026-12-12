import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPilotAuthPool } from '../builder-auth/pilot-pool.ts';
import { databaseFixture } from '../builder-auth/test-fixtures.ts';
import { authDatabaseDeadlines } from './auth-database-deadlines';
import { verifyProductionAuthDatabaseRole } from './production-role.ts';

test('requires the dedicated least-privilege login and storage execution role on real PostgreSQL', async (t) => {
  const db = await databaseFixture();
  let broker: ReturnType<typeof createPilotAuthPool> | undefined;
  try {
    await db.pool.query(
      'CREATE ROLE extra_capability NOLOGIN; CREATE ROLE baci_builder_auth_login LOGIN NOINHERIT; GRANT baci_builder_auth_storage TO baci_builder_auth_login;'
    );
    broker = createPilotAuthPool({
      ...db.pool.options,
      user: 'baci_builder_auth_login',
      options: '-c role=baci_builder_auth_storage',
      ...authDatabaseDeadlines,
      max: 1,
    });
    await verifyProductionAuthDatabaseRole(broker);
    await assert.rejects(
      verifyProductionAuthDatabaseRole(db.pool),
      /UNSAFE_AUTH_DATABASE_SESSION/
    );
    await broker.query('SET statement_timeout = 0');
    await assert.rejects(
      verifyProductionAuthDatabaseRole(broker),
      /UNBOUNDED_AUTH_DATABASE_SESSION/
    );
    await broker.query('SET statement_timeout = 2000');
    const authPool = broker;
    await t.test('bounds a slow statement and a contested lock', async () => {
      await assert.rejects(authPool.query('SELECT pg_sleep(4)'), {
        code: '57014',
      });
      await db.pool.query(
        'CREATE TABLE public.broker_lock_probe(id int); GRANT SELECT ON public.broker_lock_probe TO baci_builder_auth_storage;'
      );
      const holder = await db.pool.connect();
      try {
        await holder.query('BEGIN');
        await holder.query(
          'LOCK public.broker_lock_probe IN ACCESS EXCLUSIVE MODE'
        );
        await assert.rejects(
          authPool.query('SELECT id FROM public.broker_lock_probe'),
          {
            code: '55P03',
          }
        );
      } finally {
        await holder.query('ROLLBACK');
        holder.release();
      }
      await authPool.query('SELECT id FROM public.broker_lock_probe');
    });
    await db.pool.query('GRANT authenticated TO baci_builder_auth_login');
    await assert.rejects(
      verifyProductionAuthDatabaseRole(broker),
      /UNSAFE_AUTH_DATABASE_SESSION/
    );
    await db.pool.query('REVOKE authenticated FROM baci_builder_auth_login');
    await verifyProductionAuthDatabaseRole(broker);
    await db.pool.query('GRANT extra_capability TO baci_builder_auth_storage');
    await assert.rejects(
      verifyProductionAuthDatabaseRole(broker),
      /UNSAFE_AUTH_DATABASE_SESSION/
    );
    await db.pool.query(
      'REVOKE extra_capability FROM baci_builder_auth_storage'
    );
    await db.pool.query('ALTER ROLE baci_builder_auth_storage BYPASSRLS');
    await assert.rejects(
      verifyProductionAuthDatabaseRole(broker),
      /UNSAFE_AUTH_DATABASE_SESSION/
    );
    await db.pool.query('ALTER ROLE baci_builder_auth_storage NOBYPASSRLS');
    await verifyProductionAuthDatabaseRole(broker);
    await db.pool.query('ALTER ROLE baci_builder_auth_login INHERIT');
    await assert.rejects(
      verifyProductionAuthDatabaseRole(broker),
      /UNSAFE_AUTH_DATABASE_SESSION/
    );
  } finally {
    await broker?.end();
    await db.close();
  }
});

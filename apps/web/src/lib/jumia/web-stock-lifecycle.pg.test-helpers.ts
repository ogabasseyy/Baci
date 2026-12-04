import { readFileSync } from 'node:fs';
import { Client } from 'pg';

// The disposable runner alone supplies this opt-in, never TCP or a DB URL.
export const socket = process.env.JUMIA_STOCK_ISSUED_TEST_SOCKET;
if (socket && !/^\/tmp\/stock-issued-[a-zA-Z0-9_]+$/u.test(socket))
  throw new Error('Stock lifecycle requires the isolated fixture socket');

const statements = readFileSync(
  new URL(
    '../../../../../supabase/tests/jumia_stock_issued_work.sql',
    import.meta.url
  ),
  'utf8'
);
export const fixture =
  statements.slice(
    statements.indexOf('CREATE FUNCTION pg_temp.'),
    statements.indexOf('-- Native fixture assertions start here.')
  ) +
  readFileSync(
    new URL(
      '../../../../../supabase/tests/jumia_stock_issued_work_web_fixture.sql',
      import.meta.url
    ),
    'utf8'
  );
const clients = new Set<Client>();

export async function connect() {
  if (!socket) throw new Error('Fixture socket unavailable');
  const connection = new Client({
    host: socket,
    port: 5432,
    user: 'postgres',
    database: 'postgres',
    ssl: false,
  });
  await connection.connect();
  clients.add(connection);
  return connection;
}

export async function closeFixtureClients() {
  await Promise.allSettled([...clients].map((client) => client.end()));
  clients.clear();
}

export async function countFixtureQuotaSlots(connection: Client) {
  const { rows } = await connection.query<{ slots: number }>(
    'SELECT count(*)::int AS slots FROM jumia_quota_private.slots'
  );
  return rows[0].slots;
}

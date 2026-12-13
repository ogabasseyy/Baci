import type { Socket } from 'node:net';
import { Client } from 'pg';

export const fixtureSocket = process.env.JUMIA_ORDER_RECOVERY_TEST_SOCKET;
if (
  fixtureSocket &&
  !/^\/tmp\/order-recovery-[a-zA-Z0-9_]+$/u.test(fixtureSocket)
)
  throw Error('Order recovery requires its isolated disposable socket');

const clients = new Set<Client>();
export async function connectFixture() {
  if (!fixtureSocket) throw Error('Missing isolated order recovery socket');
  const client = new Client({
    host: fixtureSocket,
    port: 5432,
    user: 'postgres',
    database: 'postgres',
    ssl: false,
  });
  await client.connect();
  try {
    const { rows } = await client.query<{ valid: boolean }>(
      "SELECT inet_server_addr() IS NULL AND current_setting('cluster_name')='jumia-order-recovery-fixture' AS valid"
    );
    if (rows[0]?.valid !== true) throw Error('Unexpected fixture cluster');
    clients.add(client);
    return client;
  } catch (error) {
    await client.end();
    throw error;
  }
}

function destroy(client: Client) {
  clients.delete(client);
  const { stream } = (client as Client & { connection: { stream: Socket } })
    .connection;
  void client.end().catch(() => undefined);
  stream.destroy();
  return stream.destroyed;
}

export async function closeOrderFixtures() {
  const open = [...clients];
  clients.clear();
  await Promise.allSettled(open.map((client) => client.end()));
}

const operations = {
  admission: 'open_native_oauth_order_selection(',
  attest: 'attest_native_oauth_order_window(',
  import: 'import_native_oauth_order_member_with_cache(',
  claim: 'claim_native_oauth_order_notification(',
  confirm: 'confirm_native_oauth_order_notification(',
  finish: 'finish_native_oauth_order_window(',
} as const;
export type Loss = keyof typeof operations;

export function createOrderFixtureSession(loss?: Loss) {
  const lost: Loss[] = [];
  let active = 0;
  return {
    get active() {
      return active;
    },
    lost,
    acquireSession: async (signal: AbortSignal) => {
      if (signal.aborted) return null;
      const client = await connectFixture();
      active++;
      let operationSeen = false;
      return {
        getTransactionStatus: () => client.getTransactionStatus(),
        dispose: (_mode: 'reuse' | 'discard') => {
          active--;
          // Exclusive fixture connections have no pool: both dispositions
          // are physically closed and cannot mediate any further statement.
          return destroy(client);
        },
        async query(sql: string, values?: unknown[]) {
          if (loss && sql.includes(operations[loss])) operationSeen = true;
          const result = await client.query(sql, values);
          if (loss && operationSeen && !lost.length && sql === 'COMMIT') {
            if (
              result.command !== 'COMMIT' ||
              client.getTransactionStatus() !== 'I'
            )
              throw Error('Fixture did not observe a real database commit');
            lost.push(loss);
            throw Error(
              'Fixture discarded an actual native COMMIT acknowledgment'
            );
          }
          return result;
        },
      };
    },
  };
}

type SignedWrite =
  | {
      operation: 'cache';
      lease: string;
      order: string;
      canonical: string;
      cache: object;
    }
  | {
      operation: 'notification_claim' | 'notification_confirm';
      lease: string;
      order: string;
      canonical: string;
      attempt: string | null;
    };

/** Test-only local GUC/role setup copied from the SA SQL fixture, never signs
 * or contacts PostgREST. Production SQL independently checks every claim. */
export async function writeSignedSa(request: SignedWrite, signal: AbortSignal) {
  if (signal.aborted) return null;
  const client = await connectFixture();
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE');
    await client.query("SET LOCAL synchronous_commit='on'");
    await client.query("SET LOCAL request.method='POST'");
    await client.query(
      `SELECT set_config('request.jwt.claims',($1::jsonb || jsonb_build_object(
        'iat',floor(extract(epoch from clock_timestamp())),'exp',floor(extract(epoch from clock_timestamp()))+15))::text,true)`,
      [
        JSON.stringify({
          role: 'jumia_order_scheduler',
          aud: 'jumia-order-storage',
          operation: request.operation,
          environment: 'staging',
          lease: request.lease,
          order_id: request.order,
          canonical_id: request.canonical,
        }),
      ]
    );
    await client.query('SET LOCAL SESSION AUTHORIZATION authenticator');
    await client.query('SET LOCAL ROLE jumia_order_scheduler');
    if (signal.aborted) return null;
    const statement =
      request.operation === 'cache'
        ? await client.query<{ result: unknown }>(
            'SELECT public.write_jumia_order_scheduler_cache($1::uuid,$2::jsonb) AS result',
            [request.lease, JSON.stringify(request.cache)]
          )
        : await client.query<{ result: unknown }>(
            'SELECT public.write_jumia_order_scheduler_notification($1::uuid,$2::text,$3::uuid,$4::uuid) AS result',
            [request.lease, request.order, request.canonical, request.attempt]
          );
    if (
      signal.aborted ||
      statement.command !== 'SELECT' ||
      statement.rows.length !== 1
    )
      return null;
    const commit = await client.query('COMMIT');
    if (
      signal.aborted ||
      commit.command !== 'COMMIT' ||
      client.getTransactionStatus() !== 'I'
    )
      return null;
    return statement.rows[0]?.result ?? null;
  } finally {
    destroy(client);
  }
}

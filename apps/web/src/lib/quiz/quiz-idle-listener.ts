import { Client } from 'pg';

const CHANNEL = 'baci_quiz_wake_v1';
const RECONNECT_MS = 30_000;
const BUSY_RECHECK_MS = 15_000;

interface Connection {
  connect(): Promise<unknown>;
  end(): Promise<unknown>;
  query(sql: string): Promise<{ rows: { mode?: string }[] }>;
  on(event: 'notification', fn: (event: { channel: string }) => void): unknown;
  on(event: 'error' | 'end', fn: () => void): unknown;
}

// LISTEN needs a persistent direct session to the same project as PostgREST.
// Never substitute the application database URL or a transaction pool.
function connectDirect(env: Partial<NodeJS.ProcessEnv>): Connection {
  const source = new URL(env.QUIZ_LISTENER_DATABASE_URL ?? '');
  const project = new URL(env.NEXT_PUBLIC_SUPABASE_URL ?? '');
  if (
    source.hostname !== `db.${project.hostname}` ||
    project.protocol !== 'https:' ||
    !project.hostname.endsWith('.supabase.co') ||
    source.username !== 'baci_quiz_listener' ||
    !source.password ||
    !['postgres:', 'postgresql:'].includes(source.protocol) ||
    (source.port && source.port !== '5432') ||
    source.pathname !== '/postgres' ||
    source.search ||
    source.hash
  )
    throw new Error('Invalid quiz listener configuration');
  return new Client({
    host: source.hostname,
    port: 5432,
    database: 'postgres',
    user: source.username,
    password: decodeURIComponent(source.password),
    ssl: { rejectUnauthorized: true },
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    connectionTimeoutMillis: 2500,
    query_timeout: 2500,
    application_name: 'baci-quiz-wake',
  });
}

export function createQuizIdleListener(
  factory: () => Connection = () => connectDirect(process.env)
) {
  let current: Connection | undefined;
  let changed = false;
  let resume: (() => void) | undefined;
  let retryAt = 0;
  let checkAt = 0;
  function wake() {
    changed = true;
    resume?.();
    resume = undefined;
  }
  function lost(client: Connection) {
    if (current !== client) return;
    current = undefined;
    wake();
    retryAt = Date.now() + RECONNECT_MS;
    void client.end().catch(() => undefined);
  }
  return {
    async beforeSweep() {
      changed = false;
      if (current || Date.now() < retryAt) return;
      try {
        const client = factory();
        current = client;
        client.on('notification', ({ channel }) => {
          if (current === client && channel === CHANNEL) wake();
        });
        client.on('error', () => lost(client));
        client.on('end', () => lost(client));
        await client.connect();
        await client.query(`LISTEN ${CHANNEL}`);
      } catch {
        if (current) lost(current);
        retryAt = Date.now() + RECONNECT_MS;
        console.warn(
          '[quiz-finalization] wake listener unavailable, using active sweep'
        );
      }
    },
    async afterSweep(clean: boolean) {
      const client = current;
      if (!clean || !client || changed || Date.now() < checkAt) return false;
      try {
        const { rows } = await client.query(
          'SELECT quiz_wake.park_if_idle() AS mode'
        );
        if (rows[0]?.mode !== 'idle') {
          checkAt = Date.now() + BUSY_RECHECK_MS;
          return false;
        }
        // A committed write between LISTEN and this query already woke us.
        // No await separates the final check from waiter registration.
        if (changed || current !== client) return false;
        await new Promise<void>((resolve) => {
          resume = resolve;
        });
        return true;
      } catch {
        lost(client);
        console.warn(
          '[quiz-finalization] parking unavailable, using active sweep'
        );
        return false;
      }
    },
    async close() {
      const client = current;
      current = undefined;
      wake();
      await client?.end().catch(() => undefined);
    },
  };
}

import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface RedactedPsqlConnection {
  redactedUri: string;
  pgPassword: string;
}

/**
 * Extracts the password from `SUPABASE_DB_URL` into `PGPASSWORD` and returns a
 * password-stripped libpq connection URI so `psql` argv never exposes database
 * credentials in runner process listings or telemetry.
 */
export function parseRedactedPsqlConnection(
  rawDbUrl: string
): RedactedPsqlConnection {
  const trimmed = rawDbUrl.trim();
  if (!trimmed) {
    throw new Error('Missing SUPABASE_DB_URL');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid SUPABASE_DB_URL: must be a valid PostgreSQL URI');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(
      'Invalid SUPABASE_DB_URL: protocol must be postgres: or postgresql:'
    );
  }
  const pgPassword = decodeURIComponent(parsed.password);
  parsed.password = '';
  return {
    redactedUri: parsed.toString(),
    pgPassword,
  };
}

const isDirectEntry = (() => {
  try {
    return (
      Boolean(process.argv[1]) &&
      realpathSync(process.argv[1]) ===
        realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
})();

if (isDirectEntry) {
  const { redactedUri, pgPassword } = parseRedactedPsqlConnection(
    process.env.SUPABASE_DB_URL ?? ''
  );
  const rawArgs = process.argv.slice(2);
  const sepIdx = rawArgs.indexOf('--');
  const psqlFlags = sepIdx >= 0 ? rawArgs.slice(sepIdx + 1) : rawArgs;
  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  delete childEnv.SUPABASE_DB_URL;
  delete childEnv.WFP_BROKER_AUDIT_TOKEN;
  if (pgPassword) {
    childEnv.PGPASSWORD = pgPassword;
  }
  const res = spawnSync('psql', ['-d', redactedUri, ...psqlFlags], {
    stdio: 'inherit',
    env: childEnv,
  });
  if (res.error) {
    throw res.error;
  }
  process.exit(res.status ?? 1);
}

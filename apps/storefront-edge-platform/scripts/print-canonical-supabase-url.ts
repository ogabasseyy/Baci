import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSupabaseRpcOrigin } from '../src/outbound/supabase-rpc.ts';

export function resolveCanonicalSupabaseUrlFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env
): string {
  return validateSupabaseRpcOrigin(env.SUPABASE_URL?.trim() ?? '');
}

const entryPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (entryPath && fileURLToPath(import.meta.url) === entryPath) {
  try {
    process.stdout.write(resolveCanonicalSupabaseUrlFromEnv());
  } catch (err: unknown) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

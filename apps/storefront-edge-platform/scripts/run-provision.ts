import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSupabaseRpcOrigin } from '../src/outbound/supabase-rpc.ts';
import { provisionStorefrontEdgeResources } from './provision-edge-resources.ts';

export async function runProvisionFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
  runner = provisionStorefrontEdgeResources
) {
  const supabaseUrl = env.SUPABASE_URL?.trim();
  if (supabaseUrl !== undefined) {
    validateSupabaseRpcOrigin(supabaseUrl);
  }
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? '';
  const apiToken = env.CLOUDFLARE_API_TOKEN?.trim() ?? '';
  return runner({ accountId, apiToken });
}

const entryPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (entryPath && fileURLToPath(import.meta.url) === entryPath) {
  runProvisionFromEnv()
    .then((result) => {
      console.log(JSON.stringify({ status: 'ok', ...result }));
    })
    .catch((err: unknown) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    });
}

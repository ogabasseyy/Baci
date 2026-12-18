import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';

const workerClaims = z.object({
  role: z.literal('email_marketing_worker'),
  merchant_id: z.uuid(),
  exp: z.number().finite(),
});
const projectOrigin = 'https://aivqthbxdshhltbwipbr.supabase.co';

function readClaims(token: string) {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => !part)) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

export function createEmailWorkerClient(
  env: Readonly<Record<string, string | undefined>> = process.env
) {
  const token = env.EMAIL_MARKETING_WORKER_TOKEN?.trim() ?? '';
  const claims = workerClaims.safeParse(readClaims(token));
  if (!claims.success || claims.data.exp * 1000 <= Date.now()) {
    throw new Error('An unexpired email marketing worker token is required');
  }

  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/$/, '');
  const apiKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? '';
  if (
    url !== projectOrigin ||
    (!apiKey.startsWith('sb_publishable_') &&
      readClaims(apiKey)?.role !== 'anon')
  ) {
    throw new Error(
      'Email worker requires the Supabase project and its public API key'
    );
  }

  // PostgREST verifies the token signature and enforces its role and merchant scope.
  const supabase = createClient(url, apiKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: { Authorization: `Bearer ${token}` },
      fetch: (input, init) => fetch(input, { ...init, redirect: 'error' }),
    },
  });
  // Shared processors also run with web-owned clients. The VPS client exposes
  // the same operations through the merchant-checked worker RPCs.
  const rpc = supabase.rpc.bind(supabase);
  const workerRpcs = new Map([
    ['claim_email_campaign_delivery_with_quota', 'email_worker_claim_delivery'],
    [
      'record_email_campaign_delivery_event',
      'email_worker_record_delivery_event',
    ],
  ]);
  supabase.rpc = (name, args, options) =>
    rpc(workerRpcs.get(name) ?? name, args, options);
  return { supabase, merchantId: claims.data.merchant_id };
}

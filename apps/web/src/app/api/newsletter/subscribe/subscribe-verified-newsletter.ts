import 'server-only';

import { decodeJwt } from 'jose';
import type { SubscribeInput } from '@/schemas/newsletter';

const projectOrigin = 'https://aivqthbxdshhltbwipbr.supabase.co';

function readClaims(token: string) {
  try {
    return decodeJwt(token);
  } catch {
    return null;
  }
}

export async function subscribeVerifiedNewsletter(params: {
  p_email: string;
  p_merchant_id: string | null;
  p_source: SubscribeInput['source'];
}) {
  const token = process.env.NEWSLETTER_INTAKE_TOKEN?.trim() ?? '';
  const publicKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? '';
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/$/, '');
  const claims = readClaims(token);
  if (
    url !== projectOrigin ||
    claims?.role !== 'newsletter_intake' ||
    typeof claims.exp !== 'number' ||
    claims.exp * 1000 <= Date.now() ||
    !(
      publicKey.startsWith('sb_publishable_') ||
      readClaims(publicKey)?.role === 'anon'
    )
  ) {
    return { data: null, error: 'Newsletter intake credential is unavailable' };
  }

  const response = await fetch(
    `${projectOrigin}/rest/v1/rpc/subscribe_newsletter`,
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers: {
        apikey: publicKey,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    }
  );
  if (!response.ok) {
    return {
      data: null,
      error: `Newsletter RPC returned HTTP ${response.status}`,
    };
  }
  const data: unknown = await response.json();
  return { data, error: null };
}

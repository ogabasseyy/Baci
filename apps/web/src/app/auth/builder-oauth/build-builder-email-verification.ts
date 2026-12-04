import 'server-only';

import { SITE_ORIGIN } from './authorize/authorization';

export function buildBuilderEmailVerification(email: string, input: string) {
  const code = input.trim();
  if (/^\d{6}$/.test(code))
    return { email, token: code, type: 'email' } as const;
  if (code.length > 2048) return null;
  try {
    const url = new URL(code);
    if (url.username || url.password || url.hash) return null;
    const supabase = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
    const parameter =
      url.origin === supabase.origin && url.pathname === '/auth/v1/verify'
        ? 'token'
        : url.origin === SITE_ORIGIN && url.pathname === '/auth/confirm'
          ? 'token_hash'
          : null;
    if (!parameter) return null;
    const tokenHash = url.searchParams.get(parameter);
    const type = url.searchParams.get('type');
    if (
      !tokenHash ||
      !/^[a-f0-9]{56,128}$/.test(tokenHash) ||
      url.searchParams.getAll(parameter).length !== 1 ||
      url.searchParams.getAll('type').length !== 1 ||
      (type !== 'signup' && type !== 'magiclink' && type !== 'email')
    )
      return null;
    return { token_hash: tokenHash, type } as const;
  } catch {
    return null;
  }
}

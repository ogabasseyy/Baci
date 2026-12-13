import 'server-only';
import { BUILDER_CALLBACK, type BuilderCallback } from './authorization';

export function parseBuilderCallback(
  value: string | undefined,
  decision: 'approve' | 'deny'
): BuilderCallback | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      url.origin + url.pathname !== BUILDER_CALLBACK ||
      url.username ||
      url.password ||
      url.hash
    )
      return null;
    const issuers = url.searchParams.getAll('iss');
    if (issuers.length) {
      // GoTrue v2.197.0 redirects with code or error and the request state.
      // Validate an issuer when provided by the configured Supabase Auth server.
      const upstream = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
      if (issuers.length !== 1 || issuers[0] !== `${upstream.origin}/auth/v1`)
        return null;
    }
    const params = url.searchParams;
    const allowed =
      decision === 'approve'
        ? ['code', 'state', 'iss']
        : ['error', 'error_description', 'state', 'iss'];
    if (
      !params.get('state') ||
      [...params.keys()].some(
        (name) => !allowed.includes(name) || params.getAll(name).length !== 1
      ) ||
      (decision === 'approve'
        ? !params.get('code')
        : params.get('error') !== 'access_denied')
    )
      return null;
    return `${BUILDER_CALLBACK}${url.search}`;
  } catch {
    return null;
  }
}

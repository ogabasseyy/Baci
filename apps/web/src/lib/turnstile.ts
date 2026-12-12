import 'server-only';

import {
  getTurnstileConfig,
  type TurnstileConfig,
} from '@/lib/turnstile-config';

const TURNSTILE_SITEVERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1']);

export type TurnstileVerificationResult =
  | { ok: true; skipped: boolean; hostname?: string }
  | {
      ok: false;
      reason:
        | 'misconfigured'
        | 'missing_token'
        | 'invalid_hostnames'
        | 'verification_failed';
    };

interface SiteverifyPayload {
  success?: boolean;
  action?: string;
  hostname?: string;
}

export async function verifyTurnstileToken({
  token,
  expectedAction,
  remoteIp,
  config = getTurnstileConfig(),
  fetchImpl = fetch,
}: {
  token?: string;
  expectedAction: string;
  remoteIp?: string;
  config?: TurnstileConfig;
  fetchImpl?: typeof fetch;
}): Promise<TurnstileVerificationResult> {
  if (!config.secretKey) {
    if (process.env.NODE_ENV === 'production' && config.siteKey) {
      return { ok: false, reason: 'misconfigured' };
    }
    return { ok: true, skipped: true };
  }

  const normalizedToken = token?.trim();
  if (!normalizedToken) {
    return { ok: false, reason: 'missing_token' };
  }

  if (config.allowedHostnames.length === 0) {
    return { ok: false, reason: 'invalid_hostnames' };
  }

  if (
    process.env.NODE_ENV === 'production' &&
    config.allowedHostnames.some((hostname) => LOCAL_HOSTNAMES.has(hostname))
  ) {
    return { ok: false, reason: 'invalid_hostnames' };
  }

  const formBody = new URLSearchParams({
    secret: config.secretKey,
    response: normalizedToken,
  });
  if (remoteIp?.trim()) {
    formBody.set('remoteip', remoteIp.trim());
  }

  try {
    const response = await fetchImpl(TURNSTILE_SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formBody,
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      return { ok: false, reason: 'verification_failed' };
    }

    const payload = (await response.json()) as SiteverifyPayload;
    const responseHostname = payload.hostname?.trim().toLowerCase();
    const expectedSet = new Set(config.allowedHostnames);

    if (
      payload.success !== true ||
      payload.action !== expectedAction ||
      !responseHostname ||
      !expectedSet.has(responseHostname)
    ) {
      return { ok: false, reason: 'verification_failed' };
    }

    return { ok: true, skipped: false, hostname: responseHostname };
  } catch {
    return { ok: false, reason: 'verification_failed' };
  }
}

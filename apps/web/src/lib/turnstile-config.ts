export interface TurnstileConfig {
  siteKey?: string;
  secretKey?: string;
  allowedHostnames: string[];
  configured: boolean;
}

function trimmed(value: string | undefined): string | undefined {
  const next = value?.trim();
  return next ? next : undefined;
}

export function getPublicTurnstileSiteKey(): string | undefined {
  return trimmed(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
}

export function getTurnstileConfig(): TurnstileConfig {
  if (typeof window !== 'undefined') {
    throw new Error('TURNSTILE_SECRET_KEY cannot be accessed on the client');
  }
  const siteKey = getPublicTurnstileSiteKey();
  const secretKey = trimmed(process.env.TURNSTILE_SECRET_KEY);
  const rawHostnames = trimmed(process.env.TURNSTILE_HOSTNAMES);
  const allowedHostnames = (rawHostnames ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);

  return {
    siteKey,
    secretKey,
    allowedHostnames,
    configured: Boolean(secretKey),
  };
}

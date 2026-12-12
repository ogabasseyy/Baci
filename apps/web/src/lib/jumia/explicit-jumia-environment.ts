import 'server-only';

/** Quota-selected OAuth requires an explicit environment, not the staging default. */
export function getExplicitJumiaEnvironment() {
  // Match the server-route guard in env.ts, including Vitest's jsdom shim.
  if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'test')
    return undefined;
  const value = process.env.JUMIA_ENVIRONMENT;
  return value === 'staging' || value === 'production' ? value : undefined;
}

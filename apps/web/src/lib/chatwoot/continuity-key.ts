import 'server-only';

export function keyFor(store: string): string | null {
  try {
    const keys: unknown = JSON.parse(
      process.env.EKAETTE_CONTINUITY_KEYS || '{}'
    );
    if (!keys || typeof keys !== 'object' || Array.isArray(keys)) return null;
    const key = (keys as Record<string, unknown>)[store];
    return typeof key === 'string' && /^[!-~]{32,256}$/.test(key) ? key : null;
  } catch {
    return null;
  }
}

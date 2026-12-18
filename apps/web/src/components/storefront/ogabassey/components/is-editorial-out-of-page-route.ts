const EDITORIAL_ROUTE_PREFIXES = [
  '/blog',
  '/imei-check',
  '/quiz',
  '/swap',
  '/repairs',
] as const;

export function isEditorialOutOfPageRoute(pathname?: string | null): boolean {
  if (!pathname) {
    return false;
  }

  const normalized =
    pathname
      .trim()
      .toLowerCase()
      .replace(/^\/ogabassey(?=\/|$)/, '')
      .replace(/\/+$/, '') || '/';

  return EDITORIAL_ROUTE_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`)
  );
}

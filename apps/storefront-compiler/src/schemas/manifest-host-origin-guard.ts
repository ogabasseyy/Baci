const ISOLATED_PREVIEW_ORIGIN_RE =
  /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.baci-preview\.com$/;

export function validateManifestHostOrigin(
  mode: 'composable' | 'full-code',
  merchantSlug: string,
  hostOrigin?: string
): string | null {
  if (!hostOrigin) return null;
  let hostname = '';
  try {
    hostname = new URL(hostOrigin).hostname.replace(/\.+$/, '').toLowerCase();
  } catch {
    return 'Invalid hostOrigin URL';
  }
  const expectedStoreOrigin = `https://${merchantSlug}.mybaci.store`;
  if (mode === 'full-code') {
    if (
      hostOrigin !== expectedStoreOrigin &&
      !ISOLATED_PREVIEW_ORIGIN_RE.test(hostOrigin)
    ) {
      return 'full-code hostOrigin must be https://<merchantSlug>.mybaci.store or an isolated https://<preview>.baci-preview.com origin';
    }
    return null;
  }
  if (
    (hostname === 'usebaci.com' || hostname.endsWith('.usebaci.com')) &&
    hostOrigin !== `https://${merchantSlug}.usebaci.com`
  ) {
    return 'hostOrigin on usebaci.com must match merchantSlug';
  }
  if (
    (hostname === 'mybaci.store' || hostname.endsWith('.mybaci.store')) &&
    hostOrigin !== expectedStoreOrigin
  ) {
    return 'hostOrigin on mybaci.store must match merchantSlug';
  }
  return null;
}

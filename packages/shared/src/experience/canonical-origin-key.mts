/** Accept only the canonical base64url encoding of a 32-byte origin key. */
export function isCanonicalPilotOriginKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value))
    return false;
  try {
    const bytes = atob(`${value.replace(/-/g, '+').replace(/_/g, '/')}=`);
    return (
      bytes.length === 32 &&
      btoa(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') ===
        value
    );
  } catch {
    return false;
  }
}

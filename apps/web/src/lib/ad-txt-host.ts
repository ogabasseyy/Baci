const FORBIDDEN_HOST_DELIMITERS = new Set([',', '@', '/', '\\', '?', '#']);

function hasForbiddenHostCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (
      code <= 0x20 ||
      code === 0x7f ||
      FORBIDDEN_HOST_DELIMITERS.has(value[index] ?? '')
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Normalizes an HTTP `Host` header (`uri-host [":" port]`) into a lowercase
 * hostname without port or trailing FQDN dot. Fails closed (`""`) on missing,
 * multi-valued, userinfo-bearing, path/query/fragment-bearing, or malformed
 * `Host` values.
 */
export function normalizeAdTxtHost(hostHeader: string | null): string {
  if (!hostHeader) {
    return '';
  }
  const trimmed = hostHeader.trim();
  if (!trimmed || hasForbiddenHostCharacters(trimmed)) {
    return '';
  }
  try {
    const parsed = new URL(`http://${trimmed}`);
    if (
      parsed.username ||
      parsed.password ||
      parsed.pathname !== '/' ||
      parsed.search ||
      parsed.hash
    ) {
      return '';
    }
    return parsed.hostname.replace(/\.$/, '').toLowerCase();
  } catch {
    return '';
  }
}

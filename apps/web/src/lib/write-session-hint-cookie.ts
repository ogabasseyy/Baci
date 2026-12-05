/** Cart and auth bootstrap read this hint again in the same turn. */
export function writeSessionHintCookie(
  name: string,
  value: '0' | '1' | null,
  ttlSeconds: number,
  path: string
): void {
  const secure =
    typeof window !== 'undefined' && window.location.protocol === 'https:'
      ? '; Secure'
      : '';
  const maxAge = value === null ? 0 : ttlSeconds;

  // biome-ignore lint/suspicious/noDocumentCookie: an async Cookie Store write can race the next session read or navigation.
  document.cookie = `${name}=${value ?? ''}; Path=${path}; Max-Age=${maxAge}; SameSite=Lax${secure}`;
}

const CONTROL_CHARS_REGEX = /[\r\n\0]+/g;

export function sanitizeHeaderValue(value: string): string {
  return value.replace(CONTROL_CHARS_REGEX, ' ').trim();
}

export function formatSesMailbox(address: string, name?: string): string {
  const safeAddress = sanitizeHeaderValue(address);
  const displayName = name ? sanitizeHeaderValue(name) : '';
  if (!displayName) return safeAddress;
  if (/^[A-Za-z0-9 ]+$/.test(displayName)) {
    return `${displayName} <${safeAddress}>`;
  }
  if (/^[ -~]+$/.test(displayName)) {
    const quoted = displayName.replace(/["\\]/g, '\\$&');
    return `"${quoted}" <${safeAddress}>`;
  }
  const words: string[] = [];
  let part = '';
  for (const character of displayName) {
    // Base64 of 45 UTF-8 bytes fits within RFC 2047's encoded-word limit.
    if (Buffer.byteLength(part + character, 'utf8') > 45) {
      words.push(part);
      part = '';
    }
    part += character;
  }
  words.push(part);
  const encoded = words.map(
    (word) => `=?UTF-8?B?${Buffer.from(word, 'utf8').toString('base64')}?=`
  );
  return `${encoded.join(' ')} <${safeAddress}>`;
}

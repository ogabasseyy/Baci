export function buildBoundedCatalogJsonSnippet(): string {
  return `
const MAX_CATALOG_RESPONSE_BYTES = 262144;
const BOUNDED_UINT8 = Uint8Array;
const BOUNDED_UINT8_SET = Function.prototype.call.bind(Uint8Array.prototype.set);
const BOUNDED_TEXT_DECODER = TextDecoder;
const BOUNDED_TEXT_DECODE = Function.prototype.call.bind(TextDecoder.prototype.decode);
const BOUNDED_TEXT_ENCODER = TextEncoder;
const BOUNDED_TEXT_ENCODE = Function.prototype.call.bind(TextEncoder.prototype.encode);
const BOUNDED_JSON_PARSE = JSON.parse;

async function readBoundedCatalogJson(res, maxBytes) {
  const declaredLen =
    res.headers && typeof res.headers.get === 'function'
      ? res.headers.get('content-length')
      : null;
  if (declaredLen !== null && declaredLen !== '') {
    const parsedLen = Number(declaredLen);
    if (!Number.isFinite(parsedLen) || parsedLen < 0 || parsedLen > maxBytes) {
      try {
        await res.body?.cancel?.();
      } catch {}
      return null;
    }
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk =
          value instanceof BOUNDED_UINT8 ? value : new BOUNDED_UINT8(value);
        total += chunk.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {}
          return null;
        }
        chunks.push(chunk);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {}
    }
    const merged = new BOUNDED_UINT8(total);
    let offset = 0;
    for (let i = 0; i < chunks.length; i++) {
      BOUNDED_UINT8_SET(merged, chunks[i], offset);
      offset += chunks[i].byteLength;
    }
    return BOUNDED_JSON_PARSE(BOUNDED_TEXT_DECODE(new BOUNDED_TEXT_DECODER(), merged));
  }
  const text = await res.text();
  if (BOUNDED_TEXT_ENCODE(new BOUNDED_TEXT_ENCODER(), text).byteLength > maxBytes) {
    return null;
  }
  return BOUNDED_JSON_PARSE(text);
}
`;
}

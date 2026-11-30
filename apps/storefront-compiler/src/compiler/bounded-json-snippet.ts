export function buildBoundedCatalogJsonSnippet(): string {
  return `
const MAX_CATALOG_RESPONSE_BYTES = 262144;
const BOUNDED_UINT8 = Uint8Array;
const BOUNDED_UINT8_PROTO = Uint8Array.prototype;
const BOUNDED_UINT8_SET = Function.prototype.call.bind(Uint8Array.prototype.set);
const BOUNDED_IS_PROTO_OF = Function.prototype.call.bind(Object.prototype.isPrototypeOf);
const BOUNDED_TEXT_DECODER = TextDecoder;
const BOUNDED_TEXT_DECODE = Function.prototype.call.bind(TextDecoder.prototype.decode);
const BOUNDED_TEXT_ENCODER = TextEncoder;
const BOUNDED_TEXT_ENCODE = Function.prototype.call.bind(TextEncoder.prototype.encode);
const BOUNDED_JSON_PARSE = JSON.parse;
const BOUNDED_READABLE_STREAM = typeof ReadableStream === 'function' ? ReadableStream : null;
const BOUNDED_STREAM_GET_READER = BOUNDED_READABLE_STREAM
  ? Function.prototype.call.bind(ReadableStream.prototype.getReader)
  : null;
const BOUNDED_STREAM_CANCEL = BOUNDED_READABLE_STREAM
  ? Function.prototype.call.bind(ReadableStream.prototype.cancel)
  : null;
const BOUNDED_STREAM_LOCKED_GET = (() => {
  try {
    const desc = BOUNDED_READABLE_STREAM
      ? Object.getOwnPropertyDescriptor(ReadableStream.prototype, 'locked')
      : null;
    return desc && typeof desc.get === 'function' ? Function.prototype.call.bind(desc.get) : null;
  } catch {
    return null;
  }
})();
const BOUNDED_VIEW_BYTELENGTH_GET = (() => {
  try {
    const taProto = Object.getPrototypeOf(Uint8Array.prototype);
    const desc = taProto ? Object.getOwnPropertyDescriptor(taProto, 'byteLength') : null;
    return desc && typeof desc.get === 'function' ? Function.prototype.call.bind(desc.get) : null;
  } catch {
    return null;
  }
})();
const BOUNDED_READER_METHODS = (() => {
  try {
    if (!BOUNDED_READABLE_STREAM) return null;
    const proto = Object.getPrototypeOf(new BOUNDED_READABLE_STREAM().getReader());
    return proto
      ? {
          read: Function.prototype.call.bind(proto.read),
          cancel: Function.prototype.call.bind(proto.cancel),
          releaseLock: Function.prototype.call.bind(proto.releaseLock),
        }
      : null;
  } catch {
    return null;
  }
})();

function isNativeReadableStream(v) {
  if (!v || typeof v !== 'object' || !BOUNDED_STREAM_LOCKED_GET) return false;
  try {
    BOUNDED_STREAM_LOCKED_GET(v);
    return true;
  } catch {
    return false;
  }
}

function toSafeUint8Chunk(v) {
  if (v && typeof v === 'object' && BOUNDED_IS_PROTO_OF(BOUNDED_UINT8_PROTO, v)) {
    if (!BOUNDED_VIEW_BYTELENGTH_GET) return v;
    try {
      BOUNDED_VIEW_BYTELENGTH_GET(v);
      return v;
    } catch {}
  }
  return new BOUNDED_UINT8(v);
}

function safeChunkByteLength(chunk) {
  return BOUNDED_VIEW_BYTELENGTH_GET ? BOUNDED_VIEW_BYTELENGTH_GET(chunk) : chunk.byteLength;
}

async function readBoundedCatalogJson(res, maxBytes) {
  const declaredLen =
    res.headers && typeof res.headers.get === 'function'
      ? res.headers.get('content-length')
      : null;
  const body = res.body;
  const isNativeStream = isNativeReadableStream(body);
  if (declaredLen !== null && declaredLen !== '') {
    const parsedLen = Number(declaredLen);
    if (!Number.isFinite(parsedLen) || parsedLen < 0 || parsedLen > maxBytes) {
      try {
        if (isNativeStream && BOUNDED_STREAM_CANCEL) await BOUNDED_STREAM_CANCEL(body);
        else await body?.cancel?.();
      } catch {}
      return null;
    }
  }
  if (body && (isNativeStream || typeof body.getReader === 'function')) {
    const reader =
      isNativeStream && BOUNDED_STREAM_GET_READER ? BOUNDED_STREAM_GET_READER(body) : body.getReader();
    const useCapturedReader = Boolean(isNativeStream && BOUNDED_READER_METHODS);
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = useCapturedReader
          ? await BOUNDED_READER_METHODS.read(reader)
          : await reader.read();
        if (done) break;
        const chunk = toSafeUint8Chunk(value);
        total += safeChunkByteLength(chunk);
        if (total > maxBytes) {
          try {
            if (useCapturedReader) await BOUNDED_READER_METHODS.cancel(reader);
            else await reader.cancel();
          } catch {}
          return null;
        }
        chunks.push(chunk);
      }
    } finally {
      try {
        if (useCapturedReader) BOUNDED_READER_METHODS.releaseLock(reader);
        else reader.releaseLock();
      } catch {}
    }
    const merged = new BOUNDED_UINT8(total);
    let offset = 0;
    for (let i = 0; i < chunks.length; i++) {
      BOUNDED_UINT8_SET(merged, chunks[i], offset);
      offset += safeChunkByteLength(chunks[i]);
    }
    const decoded = BOUNDED_TEXT_DECODE(new BOUNDED_TEXT_DECODER(), merged);
    return BOUNDED_JSON_PARSE(decoded);
  }
  const text = await res.text();
  if (BOUNDED_TEXT_ENCODE(new BOUNDED_TEXT_ENCODER(), text).byteLength > maxBytes) {
    return null;
  }
  return BOUNDED_JSON_PARSE(text);
}
`;
}

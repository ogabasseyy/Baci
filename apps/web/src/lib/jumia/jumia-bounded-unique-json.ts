import 'server-only';

// Match the existing bounded reader's tree budget. The caller enforces the
// raw UTF-8 byte limit before passing in text.
const MAX_JSON_NODES = 8192;
const MAX_JSON_DEPTH = 64;

function skipJsonSpace(text: string, offset: number): number {
  for (let i = offset; i < text.length; i++) {
    switch (text[i]) {
      case ' ':
      case '\t':
      case '\r':
      case '\n':
        break;
      default:
        return i;
    }
  }
  return text.length;
}

function afterString(text: string, offset: number): number {
  for (let i = offset + 1; i < text.length; i++) {
    if (text[i] === '"') return i + 1;
    if (text[i] === '\\') i++;
  }
  return -1;
}

/** Scan property names before native parsing can collapse duplicate keys.
 * JSON.parse remains responsible for the full grammar and escape validity. */
export function parseBoundedUniqueJumiaJson(
  text: string
): { body: unknown } | null {
  const primitive =
    /(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/y;
  const frames: (Set<string> | null)[] = [];
  let nodes = 0;
  let keys = 0;
  let offset = skipJsonSpace(text, 0);

  try {
    while (offset < text.length) {
      const char = text[offset];
      switch (char) {
        case '{':
        case '[':
          if (++nodes > MAX_JSON_NODES || frames.length >= MAX_JSON_DEPTH)
            return null;
          frames.push(char === '{' ? new Set<string>() : null);
          offset++;
          break;
        case '}':
          if (!(frames.pop() instanceof Set)) return null;
          offset++;
          break;
        case ']':
          if (frames.pop() !== null) return null;
          offset++;
          break;
        case ',':
        case ':':
          offset++;
          break;
        case '"': {
          const end = afterString(text, offset);
          if (end < 0) return null;
          const next = skipJsonSpace(text, end);
          const objectKeys = frames.at(-1);
          if (objectKeys && text[next] === ':') {
            // Decode escapes (including surrogate pairs), so literal and
            // escaped spellings of the same property cannot disagree.
            if (++keys > MAX_JSON_NODES) return null;
            const key: unknown = JSON.parse(text.slice(offset, end));
            if (typeof key !== 'string' || objectKeys.has(key)) return null;
            objectKeys.add(key);
          } else if (++nodes > MAX_JSON_NODES) {
            return null;
          }
          offset = next;
          break;
        }
        default:
          if (++nodes > MAX_JSON_NODES) return null;
          primitive.lastIndex = offset;
          if (!primitive.test(text)) return null;
          offset = primitive.lastIndex;
      }
      offset = skipJsonSpace(text, offset);
    }
    if (frames.length) return null;
    const body: unknown = JSON.parse(text);
    return { body };
  } catch {
    return null;
  }
}

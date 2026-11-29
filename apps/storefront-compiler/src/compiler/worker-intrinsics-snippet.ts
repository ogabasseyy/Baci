export function buildWorkerIntrinsicsSnippet(): string {
  return `
const SAFE_PERF_NOW = performance.now.bind(performance);
const SAFE_MATH_MAX = Math.max;
const SAFE_NUM_TO_FIXED = Function.prototype.call.bind(Number.prototype.toFixed);
const SAFE_STR_REPLACE = Function.prototype.call.bind(String.prototype.replace);
const SAFE_STR_STARTS_WITH = Function.prototype.call.bind(String.prototype.startsWith);
const SAFE_STR_INDEX_OF = Function.prototype.call.bind(String.prototype.indexOf);
const SAFE_STR_SLICE = Function.prototype.call.bind(String.prototype.slice);
const SAFE_STR_TO_LOWER = Function.prototype.call.bind(String.prototype.toLowerCase);
const SAFE_STR_CHAR_CODE = Function.prototype.call.bind(String.prototype.charCodeAt);
const SAFE_STRING = String;
const SAFE_JSON_STRINGIFY = JSON.stringify;
const SAFE_ARRAY_IS_ARRAY = Array.isArray;
const SAFE_ARRAY_SOME = Function.prototype.call.bind(Array.prototype.some);
const SAFE_RESPONSE = Response;
const SAFE_URL = URL;
const SAFE_DEFINE_PROP = Object.defineProperty;
const SAFE_GET_OWN_DESCS = Object.getOwnPropertyDescriptors;
const SAFE_REFLECT_KEYS = Reflect.ownKeys;
const SAFE_DELETE_PROP = Reflect.deleteProperty;
const SAFE_OBJ_GET_PROTO = Object.getPrototypeOf;
const SAFE_OBJ_SET_PROTO = Object.setPrototypeOf;
const SAFE_SET_CTOR = Set;
const SAFE_SET_HAS = Function.prototype.call.bind(Set.prototype.has);
const HTTP_ORIGIN_RE = /^https?:\\/\\//i;
const CONNECT_SRC_RE = /connect-src ([^;]+)/;
const SAFE_RE_TEST = Function.prototype.call.bind(RegExp.prototype.test);

const RAW_INTRINSIC_TARGETS = [
  Object, Object.prototype, Function, Function.prototype,
  Array, Array.prototype, String, String.prototype,
  Number, Number.prototype, Boolean, Boolean.prototype,
  Math, Date, Date.prototype, RegExp, RegExp.prototype,
  Error, Error.prototype, JSON, Promise, Promise.prototype,
  Map, Map.prototype, Set, Set.prototype,
  WeakMap, WeakMap.prototype, WeakSet, WeakSet.prototype,
  Reflect, URL, URL.prototype, URLSearchParams, URLSearchParams.prototype,
  Response, Response.prototype, Request, Request.prototype,
  Headers, Headers.prototype, AbortController, AbortController.prototype,
  typeof AbortSignal !== 'undefined' ? AbortSignal : null,
  typeof AbortSignal !== 'undefined' ? AbortSignal.prototype : null,
  typeof TextEncoder !== 'undefined' ? TextEncoder : null,
  typeof TextEncoder !== 'undefined' ? TextEncoder.prototype : null,
  typeof TextDecoder !== 'undefined' ? TextDecoder : null,
  typeof TextDecoder !== 'undefined' ? TextDecoder.prototype : null,
  performance,
  globalThis,
].filter((t) => t !== null && (typeof t === 'object' || typeof t === 'function'));

const INTRINSIC_SNAPSHOTS = RAW_INTRINSIC_TARGETS.map((target) => {
  const keys = SAFE_REFLECT_KEYS(target);
  return {
    target,
    isGlobal: target === globalThis,
    descs: SAFE_GET_OWN_DESCS(target),
    keys,
    keySet: new SAFE_SET_CTOR(keys),
    proto: SAFE_OBJ_GET_PROTO(target),
  };
});

function restoreIsolateIntrinsics() {
  for (let i = 0; i < INTRINSIC_SNAPSHOTS.length; i++) {
    const { target, isGlobal, descs, keys, keySet, proto } = INTRINSIC_SNAPSHOTS[i];
    if (!isGlobal && SAFE_OBJ_GET_PROTO(target) !== proto) {
      try { SAFE_OBJ_SET_PROTO(target, proto); } catch {}
    }
    if (!isGlobal) {
      const currentKeys = SAFE_REFLECT_KEYS(target);
      for (let c = 0; c < currentKeys.length; c++) {
        const curKey = currentKeys[c];
        if (!SAFE_SET_HAS(keySet, curKey)) {
          try { SAFE_DELETE_PROP(target, curKey); } catch {}
        }
      }
    }
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      const orig = descs[key];
      if (!orig) continue;
      try { SAFE_DEFINE_PROP(target, key, orig); } catch {}
    }
  }
}

const BLOCKED_CONTAINER_TAGS = new SAFE_SET_CTOR(['script', 'iframe', 'object']);
const BLOCKED_VOID_TAGS = new SAFE_SET_CTOR(['meta', 'base', 'embed']);

function findHtmlTagEnd(s, startIdx, len) {
  let quote = 0;
  for (let i = startIdx; i < len; i++) {
    const ch = SAFE_STR_CHAR_CODE(s, i);
    if (quote !== 0) {
      if (ch === quote) quote = 0;
    } else if (ch === 34 || ch === 39) {
      quote = ch;
    } else if (ch === 62) {
      return i;
    }
  }
  return -1;
}

function neutralizeExecutableSsrMarkup(rawHtml) {
  const s = SAFE_STRING(rawHtml);
  const len = s.length;
  if (SAFE_STR_INDEX_OF(s, '<') === -1) return s;
  let out = '';
  let cursor = 0;
  while (cursor < len) {
    const lt = SAFE_STR_INDEX_OF(s, '<', cursor);
    if (lt === -1) {
      out += SAFE_STR_SLICE(s, cursor);
      break;
    }
    let p = lt + 1;
    let isClose = false;
    if (p < len && SAFE_STR_CHAR_CODE(s, p) === 47) {
      isClose = true;
      p++;
    }
    const nameStart = p;
    while (p < len) {
      const c = SAFE_STR_CHAR_CODE(s, p);
      if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57)) p++;
      else break;
    }
    if (p === nameStart) {
      out += SAFE_STR_SLICE(s, cursor, lt + 1);
      cursor = lt + 1;
      continue;
    }
    const nextCh = p < len ? SAFE_STR_CHAR_CODE(s, p) : -1;
    const validDelim = nextCh === -1 || nextCh === 62 || nextCh === 47 || nextCh === 32 || nextCh === 9 || nextCh === 10 || nextCh === 12 || nextCh === 13;
    const tag = validDelim ? SAFE_STR_TO_LOWER(SAFE_STR_SLICE(s, nameStart, p)) : '';
    const isContainer = tag !== '' && SAFE_SET_HAS(BLOCKED_CONTAINER_TAGS, tag);
    const isVoid = tag !== '' && SAFE_SET_HAS(BLOCKED_VOID_TAGS, tag);
    if (!isContainer && !isVoid) {
      const tagEnd = findHtmlTagEnd(s, p, len);
      if (tagEnd === -1) {
        out += SAFE_STR_SLICE(s, cursor);
        break;
      }
      out += SAFE_STR_SLICE(s, cursor, tagEnd + 1);
      cursor = tagEnd + 1;
      continue;
    }
    out += SAFE_STR_SLICE(s, cursor, lt);
    const tagEnd = findHtmlTagEnd(s, p, len);
    if (tagEnd === -1) break;
    let prevNonWs = tagEnd - 1;
    while (prevNonWs >= p && SAFE_STR_CHAR_CODE(s, prevNonWs) <= 32) prevNonWs--;
    const selfClosing = !isClose && SAFE_STR_CHAR_CODE(s, prevNonWs) === 47;
    cursor = tagEnd + 1;
    if (isContainer && !isClose && !selfClosing) {
      const lowerRest = SAFE_STR_TO_LOWER(SAFE_STR_SLICE(s, cursor));
      let searchPos = 0;
      let closeEnd = -1;
      while (searchPos < lowerRest.length) {
        const idx = SAFE_STR_INDEX_OF(lowerRest, '</' + tag, searchPos);
        if (idx === -1) break;
        const after = idx + 2 + tag.length;
        const ac = after < lowerRest.length ? SAFE_STR_CHAR_CODE(lowerRest, after) : -1;
        if (ac === 62 || ac === 47 || ac === 32 || ac === 9 || ac === 10 || ac === 12 || ac === 13) {
          const endGt = SAFE_STR_INDEX_OF(lowerRest, '>', after);
          closeEnd = endGt === -1 ? len : cursor + endGt + 1;
          break;
        }
        searchPos = after;
      }
      cursor = closeEnd === -1 ? len : closeEnd;
    }
  }
  return out;
}
`;
}

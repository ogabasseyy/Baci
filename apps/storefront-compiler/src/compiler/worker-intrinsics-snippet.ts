import { buildSsrMarkupSanitizerSnippet } from './ssr-markup-sanitizer-snippet';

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
const SAFE_OBJECT = Object;
const SAFE_OBJ_CREATE = Object.create;
const SAFE_DEFINE_PROP = Object.defineProperty;
const SAFE_DEFINE_PROPS = Object.defineProperties;
const SAFE_REFLECT_DEF_PROP = Reflect.defineProperty;
const SAFE_GET_OWN_DESC = Object.getOwnPropertyDescriptor;
const SAFE_GET_OWN_DESCS = Object.getOwnPropertyDescriptors;
const SAFE_REFLECT_KEYS = Reflect.ownKeys;
const SAFE_DELETE_PROP = Reflect.deleteProperty;
const SAFE_OBJ_GET_PROTO = Object.getPrototypeOf;
const SAFE_OBJ_SET_PROTO = Object.setPrototypeOf;
const SAFE_OBJ_IS_EXTENSIBLE = Object.isExtensible;
const SAFE_OBJ_FREEZE = Object.freeze;
const SAFE_OBJ_SEAL = Object.seal;
const SAFE_OBJ_PREVENT_EXT = Object.preventExtensions;
const SAFE_REFLECT_PREVENT_EXT = Reflect.preventExtensions;
const SAFE_TYPE_ERROR = TypeError;
const SAFE_SET_CTOR = Set;
const SAFE_SET_HAS = Function.prototype.call.bind(Set.prototype.has);
const HTTP_ORIGIN_RE = /^https?:\\/\\//i;
const CONNECT_SRC_RE = /connect-src ([^;]+)/;
const SAFE_RE_TEST = Function.prototype.call.bind(RegExp.prototype.test);

const STREAM_DEFAULT_READER_PROTO = (() => {
  try {
    return typeof ReadableStream === 'function'
      ? SAFE_OBJ_GET_PROTO(new ReadableStream().getReader())
      : null;
  } catch {
    return null;
  }
})();
const STREAM_BYOB_READER_PROTO = (() => {
  try {
    return typeof ReadableStream === 'function'
      ? SAFE_OBJ_GET_PROTO(new ReadableStream({ type: 'bytes' }).getReader({ mode: 'byob' }))
      : null;
  } catch {
    return null;
  }
})();

const EXTRA_PROTOTYPE_SEEDS = [
  (() => { try { return SAFE_OBJ_GET_PROTO([][Symbol.iterator]()); } catch { return null; } })(),
  (() => { try { return SAFE_OBJ_GET_PROTO(''[Symbol.iterator]()); } catch { return null; } })(),
  (() => { try { return SAFE_OBJ_GET_PROTO(new Map()[Symbol.iterator]()); } catch { return null; } })(),
  (() => { try { return SAFE_OBJ_GET_PROTO(new Set()[Symbol.iterator]()); } catch { return null; } })(),
  (() => { try { return SAFE_OBJ_GET_PROTO('a'.matchAll(/a/g)); } catch { return null; } })(),
  (() => { try { return SAFE_OBJ_GET_PROTO(new URLSearchParams()[Symbol.iterator]()); } catch { return null; } })(),
  (() => { try { return SAFE_OBJ_GET_PROTO(new Headers()[Symbol.iterator]()); } catch { return null; } })(),
  (() => { try { const g = function* () {}; return g.constructor; } catch { return null; } })(),
  (() => { try { const g = function* () {}; return g.prototype; } catch { return null; } })(),
  (() => { try { const a = async () => {}; return a.constructor; } catch { return null; } })(),
  (() => { try { const ag = async function* () {}; return ag.constructor; } catch { return null; } })(),
  (() => { try { const ag = async function* () {}; return ag.prototype; } catch { return null; } })(),
  (() => {
    try {
      return typeof ReadableStream === 'function' && typeof ReadableStream.prototype[Symbol.asyncIterator] === 'function'
        ? SAFE_OBJ_GET_PROTO(new ReadableStream()[Symbol.asyncIterator]())
        : null;
    } catch { return null; }
  })(),
];

const SEED_INTRINSIC_TARGETS = [
  Object, Object.prototype, Function, Function.prototype,
  Array, Array.prototype, String, String.prototype,
  Number, Number.prototype, Boolean, Boolean.prototype,
  Math, Date, Date.prototype, RegExp, RegExp.prototype,
  Error, Error.prototype, JSON, Promise, Promise.prototype,
  Map, Map.prototype, Set, Set.prototype,
  WeakMap, WeakMap.prototype, WeakSet, WeakSet.prototype,
  Reflect, URL, URL.prototype, URLSearchParams, URLSearchParams.prototype,
  Uint8Array, Uint8Array.prototype,
  SAFE_OBJ_GET_PROTO(Uint8Array), SAFE_OBJ_GET_PROTO(Uint8Array.prototype),
  ArrayBuffer, ArrayBuffer.prototype, DataView, DataView.prototype,
  Response, Response.prototype, Request, Request.prototype,
  Headers, Headers.prototype, AbortController, AbortController.prototype,
  typeof ReadableStream !== 'undefined' ? ReadableStream : null,
  typeof ReadableStream !== 'undefined' ? ReadableStream.prototype : null,
  typeof ReadableStreamDefaultReader !== 'undefined' ? ReadableStreamDefaultReader : null,
  STREAM_DEFAULT_READER_PROTO,
  typeof ReadableStreamBYOBReader !== 'undefined' ? ReadableStreamBYOBReader : null,
  STREAM_BYOB_READER_PROTO,
  typeof WritableStream !== 'undefined' ? WritableStream : null,
  typeof WritableStream !== 'undefined' ? WritableStream.prototype : null,
  typeof TransformStream !== 'undefined' ? TransformStream : null,
  typeof TransformStream !== 'undefined' ? TransformStream.prototype : null,
  typeof EventTarget !== 'undefined' ? EventTarget : null,
  typeof EventTarget !== 'undefined' ? EventTarget.prototype : null,
  typeof AbortSignal !== 'undefined' ? AbortSignal : null,
  typeof AbortSignal !== 'undefined' ? AbortSignal.prototype : null,
  typeof TextEncoder !== 'undefined' ? TextEncoder : null,
  typeof TextEncoder !== 'undefined' ? TextEncoder.prototype : null,
  typeof TextDecoder !== 'undefined' ? TextDecoder : null,
  typeof TextDecoder !== 'undefined' ? TextDecoder.prototype : null,
  ...EXTRA_PROTOTYPE_SEEDS,
  performance,
  globalThis,
].filter((t) => t !== null && (typeof t === 'object' || typeof t === 'function'));

const RAW_INTRINSIC_TARGETS = (() => {
  const seen = new SAFE_SET_CTOR();
  const list = [];
  for (let i = 0; i < SEED_INTRINSIC_TARGETS.length; i++) {
    let cur = SEED_INTRINSIC_TARGETS[i];
    while (cur !== null && (typeof cur === 'object' || typeof cur === 'function') && !SAFE_SET_HAS(seen, cur)) {
      seen.add(cur);
      list.push(cur);
      if (cur === globalThis) break;
      cur = SAFE_OBJ_GET_PROTO(cur);
    }
  }
  return list;
})();

const PROTECTED_INTRINSIC_SET = new SAFE_SET_CTOR(RAW_INTRINSIC_TARGETS);

function toSafePropertyKey(prop) {
  const holder = SAFE_OBJ_CREATE(null);
  holder[prop] = 1;
  return SAFE_REFLECT_KEYS(holder)[0];
}

function snapshotIntrinsicDescriptor(desc) {
  if (desc === null || (typeof desc !== 'object' && typeof desc !== 'function')) {
    throw new SAFE_TYPE_ERROR('Property description must be an object');
  }
  const snap = SAFE_OBJ_CREATE(null);
  if ('enumerable' in desc) snap.enumerable = Boolean(desc.enumerable);
  if ('configurable' in desc) snap.configurable = Boolean(desc.configurable);
  const hasValue = 'value' in desc;
  if (hasValue) snap.value = desc.value;
  const hasWritable = 'writable' in desc;
  if (hasWritable) snap.writable = Boolean(desc.writable);
  const hasGet = 'get' in desc;
  if (hasGet) {
    const g = desc.get;
    if (g !== undefined && typeof g !== 'function') throw new SAFE_TYPE_ERROR('Getter must be a function');
    snap.get = g;
  }
  const hasSet = 'set' in desc;
  if (hasSet) {
    const s = desc.set;
    if (s !== undefined && typeof s !== 'function') throw new SAFE_TYPE_ERROR('Setter must be a function');
    snap.set = s;
  }
  if ((hasGet || hasSet) && (hasValue || hasWritable)) {
    throw new SAFE_TYPE_ERROR('Invalid property descriptor');
  }
  return snap;
}

Object.defineProperty = function guardedDefineProperty(target, prop, desc) {
  if (!SAFE_SET_HAS(PROTECTED_INTRINSIC_SET, target)) return SAFE_DEFINE_PROP(target, prop, desc);
  if (target === null || (typeof target !== 'object' && typeof target !== 'function')) {
    return SAFE_DEFINE_PROP(target, prop, desc);
  }
  const key = toSafePropertyKey(prop);
  const snap = snapshotIntrinsicDescriptor(desc);
  if (snap.configurable !== true) {
    throw new SAFE_TYPE_ERROR('Non-configurable intrinsic mutation is forbidden');
  }
  return SAFE_DEFINE_PROP(target, key, snap);
};
Object.defineProperties = function guardedDefineProperties(target, props) {
  if (!SAFE_SET_HAS(PROTECTED_INTRINSIC_SET, target) || props === null || props === undefined) {
    return SAFE_DEFINE_PROPS(target, props);
  }
  const propObj = SAFE_OBJECT(props);
  const pKeys = SAFE_REFLECT_KEYS(propObj);
  const safeBag = SAFE_OBJ_CREATE(null);
  for (let i = 0; i < pKeys.length; i++) {
    const k = pKeys[i];
    const ownDesc = SAFE_GET_OWN_DESC(propObj, k);
    if (ownDesc && ownDesc.enumerable) {
      const snap = snapshotIntrinsicDescriptor(propObj[k]);
      if (snap.configurable !== true) throw new SAFE_TYPE_ERROR('Non-configurable intrinsic mutation is forbidden');
      const bagEntry = SAFE_OBJ_CREATE(null);
      bagEntry.enumerable = true;
      bagEntry.configurable = true;
      bagEntry.value = snap;
      SAFE_DEFINE_PROP(safeBag, k, bagEntry);
    }
  }
  return SAFE_DEFINE_PROPS(target, safeBag);
};
Reflect.defineProperty = function guardedReflectDefineProperty(target, prop, desc) {
  if (target === null || (typeof target !== 'object' && typeof target !== 'function')) {
    return SAFE_REFLECT_DEF_PROP(target, prop, desc);
  }
  if (!SAFE_SET_HAS(PROTECTED_INTRINSIC_SET, target)) return SAFE_REFLECT_DEF_PROP(target, prop, desc);
  const key = toSafePropertyKey(prop);
  const snap = snapshotIntrinsicDescriptor(desc);
  if (snap.configurable !== true) return false;
  return SAFE_REFLECT_DEF_PROP(target, key, snap);
};
Object.freeze = function guardedFreeze(target) {
  if (SAFE_SET_HAS(PROTECTED_INTRINSIC_SET, target)) {
    throw new SAFE_TYPE_ERROR('Freezing intrinsics is forbidden');
  }
  return SAFE_OBJ_FREEZE(target);
};
Object.seal = function guardedSeal(target) {
  if (SAFE_SET_HAS(PROTECTED_INTRINSIC_SET, target)) {
    throw new SAFE_TYPE_ERROR('Sealing intrinsics is forbidden');
  }
  return SAFE_OBJ_SEAL(target);
};
Object.preventExtensions = function guardedPreventExtensions(target) {
  if (SAFE_SET_HAS(PROTECTED_INTRINSIC_SET, target)) {
    throw new SAFE_TYPE_ERROR('Preventing intrinsic extensions is forbidden');
  }
  return SAFE_OBJ_PREVENT_EXT(target);
};
Reflect.preventExtensions = function guardedReflectPreventExtensions(target) {
  if (SAFE_SET_HAS(PROTECTED_INTRINSIC_SET, target)) return false;
  return SAFE_REFLECT_PREVENT_EXT(target);
};

let isolateCorrupted = false;

const INTRINSIC_SNAPSHOTS = RAW_INTRINSIC_TARGETS.map((target) => {
  const keys = SAFE_REFLECT_KEYS(target);
  return {
    target,
    isGlobal: target === globalThis,
    descs: SAFE_GET_OWN_DESCS(target),
    keys,
    keySet: new SAFE_SET_CTOR(keys),
    proto: SAFE_OBJ_GET_PROTO(target),
    extensible: SAFE_OBJ_IS_EXTENSIBLE(target),
  };
});

function restoreIsolateIntrinsics() {
  if (isolateCorrupted) return false;
  for (let i = 0; i < INTRINSIC_SNAPSHOTS.length; i++) {
    const { target, isGlobal, descs, keys, keySet, proto, extensible } = INTRINSIC_SNAPSHOTS[i];
    if (!isGlobal && SAFE_OBJ_IS_EXTENSIBLE(target) !== extensible) {
      isolateCorrupted = true;
    }
    if (!isGlobal && SAFE_OBJ_GET_PROTO(target) !== proto) {
      try {
        SAFE_OBJ_SET_PROTO(target, proto);
      } catch {}
      if (SAFE_OBJ_GET_PROTO(target) !== proto) isolateCorrupted = true;
    }
    if (!isGlobal) {
      const currentKeys = SAFE_REFLECT_KEYS(target);
      for (let c = 0; c < currentKeys.length; c++) {
        const curKey = currentKeys[c];
        if (!SAFE_SET_HAS(keySet, curKey)) {
          let deleted = false;
          try {
            deleted = SAFE_DELETE_PROP(target, curKey) === true;
          } catch {}
          if (!deleted) isolateCorrupted = true;
        }
      }
    }
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      const orig = descs[key];
      if (!orig) continue;
      try {
        SAFE_DEFINE_PROP(target, key, orig);
      } catch {
        isolateCorrupted = true;
      }
    }
  }
  return !isolateCorrupted;
}

${buildSsrMarkupSanitizerSnippet()}
`;
}

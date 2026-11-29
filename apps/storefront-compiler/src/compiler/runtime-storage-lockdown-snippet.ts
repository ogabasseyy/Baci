import { buildRuntimeSubframeInsertionGuardSnippet } from './runtime-subframe-insertion-guard';

export function buildRuntimeStorageLockdownSnippet(): string {
  return `
const NATIVE_OBJ_FREEZE_ST = Object.freeze;
const NATIVE_RE_TEST_ST = NATIVE_FN_CALL.bind(RegExp.prototype.test);
const FORBIDDEN_SUBFRAME_TAG_RE = /^(?:iframe|frame|fencedframe|portal|object|embed)$/i;
const FORBIDDEN_SUBFRAME_HTML_RE = /<\\s*\\/?\\s*(?:iframe|frame|fencedframe|portal|object|embed)(?:[\\s/>]|$)/i;

const INERT_STORAGE = (() => {
  const s = NATIVE_OBJ_CREATE(null);
  s.length = 0;
  s.key = () => null;
  s.getItem = () => null;
  s.setItem = () => {};
  s.removeItem = () => {};
  s.clear = () => {};
  return NATIVE_OBJ_FREEZE_ST ? NATIVE_OBJ_FREEZE_ST(s) : s;
})();

const EMPTY_FRAMES_VIEW = NATIVE_OBJ_FREEZE_ST
  ? NATIVE_OBJ_FREEZE_ST({ length: 0 })
  : { length: 0 };

function defineLockedGetter(target, prop, getter) {
  if (!target || (typeof target !== 'object' && typeof target !== 'function')) return;
  try {
    NATIVE_OBJ_DEF_PROP(target, prop, {
      configurable: false,
      enumerable: false,
      get: getter,
    });
  } catch {}
}

function defineLockedValue(target, prop, val) {
  if (!target || (typeof target !== 'object' && typeof target !== 'function')) return;
  try {
    NATIVE_OBJ_DEF_PROP(target, prop, {
      configurable: false,
      writable: false,
      value: val,
    });
  } catch {}
}

function wrapHtmlSinkSetter(proto, prop) {
  if (!proto) return;
  const desc = NATIVE_OBJ_GET_OWN_DESC(proto, prop);
  if (!desc || !desc.configurable || typeof desc.set !== 'function') return;
  const setFn = NATIVE_FN_CALL.bind(desc.set);
  const getFn = typeof desc.get === 'function' ? NATIVE_FN_CALL.bind(desc.get) : null;
  try {
    NATIVE_OBJ_DEF_PROP(proto, prop, {
      configurable: false,
      enumerable: !!desc.enumerable,
      ...(getFn ? { get: function getHtml() { return getFn(this); } } : {}),
      set: function setSafeHtml(val) {
        const str = \`\${val}\`;
        if (NATIVE_RE_TEST_ST(FORBIDDEN_SUBFRAME_HTML_RE, str)) {
          rejectBlockedNetworkApi('Subframe HTML injection');
        }
        return setFn(this, str);
      },
    });
  } catch {}
}

function lockClientStorageIntrinsics() {
  const storageProto = typeof Storage === 'function' ? Storage.prototype : null;
  if (storageProto) {
    defineLockedGetter(storageProto, 'length', () => 0);
    defineLockedValue(storageProto, 'key', () => null);
    defineLockedValue(storageProto, 'getItem', () => null);
    defineLockedValue(storageProto, 'setItem', () => {});
    defineLockedValue(storageProto, 'removeItem', () => {});
    defineLockedValue(storageProto, 'clear', () => {});
  }
  for (const k of ['localStorage', 'sessionStorage']) {
    defineLockedGetter(WIN_PROTO, k, () => INERT_STORAGE);
    defineLockedGetter(window, k, () => INERT_STORAGE);
    defineLockedGetter(globalThis, k, () => INERT_STORAGE);
  }
  for (const k of ['indexedDB', 'caches', 'openDatabase', 'webkitStorageInfo', 'cookieStore']) {
    defineLockedGetter(WIN_PROTO, k, () => undefined);
    defineLockedGetter(window, k, () => undefined);
    defineLockedGetter(globalThis, k, () => undefined);
  }
  defineLockedGetter(WIN_PROTO, 'frames', () => EMPTY_FRAMES_VIEW);
  defineLockedGetter(window, 'frames', () => EMPTY_FRAMES_VIEW);
  try { NATIVE_OBJ_DEF_PROP(WIN_PROTO, 'name', { configurable: false, get: () => '', set: () => {} }); } catch {}
  try { NATIVE_OBJ_DEF_PROP(window, 'name', { configurable: false, get: () => '', set: () => {} }); } catch {}

  const rejectAsyncStorage = (name) => () => NATIVE_PROMISE_REJECT(new NATIVE_TYPE_ERR(name + ' is disabled in isolated storefront runtime'));
  const idbProto = typeof IDBFactory === 'function' ? IDBFactory.prototype : null;
  if (idbProto) {
    for (const m of ['open', 'deleteDatabase']) defineLockedValue(idbProto, m, () => rejectBlockedNetworkApi('indexedDB'));
    if ('databases' in idbProto) defineLockedValue(idbProto, 'databases', rejectAsyncStorage('indexedDB'));
  }
  const cacheStorageProto = typeof CacheStorage === 'function' ? CacheStorage.prototype : null;
  if (cacheStorageProto) {
    for (const m of ['open', 'match', 'has', 'delete', 'keys']) {
      if (m in cacheStorageProto) defineLockedValue(cacheStorageProto, m, rejectAsyncStorage('CacheStorage'));
    }
  }
  const navProto = typeof Navigator === 'function' ? Navigator.prototype : null;
  const navInst = typeof navigator === 'object' ? navigator : null;
  for (const nk of ['storage', 'serviceWorker', 'locks']) {
    defineLockedGetter(navProto, nk, () => undefined);
    defineLockedGetter(navInst, nk, () => undefined);
  }
  const storageMgrProto = typeof StorageManager === 'function' ? StorageManager.prototype : null;
  if (storageMgrProto) {
    for (const m of ['getDirectory', 'persist', 'persisted', 'estimate']) {
      if (m in storageMgrProto) defineLockedValue(storageMgrProto, m, rejectAsyncStorage('navigator.storage'));
    }
  }
  const swProto = typeof ServiceWorkerContainer === 'function' ? ServiceWorkerContainer.prototype : null;
  if (swProto) {
    for (const m of ['register', 'getRegistration', 'getRegistrations']) {
      if (m in swProto) defineLockedValue(swProto, m, rejectAsyncStorage('serviceWorker'));
    }
  }

  if (DOC_PROTO && CALL_DOC_CREATE_ELEM) {
    defineLockedValue(DOC_PROTO, 'createElement', function createGuardedElement(tagName, options) {
      const tag = \`\${tagName}\`;
      if (NATIVE_RE_TEST_ST(FORBIDDEN_SUBFRAME_TAG_RE, NATIVE_STR_TRIM(tag))) {
        rejectBlockedNetworkApi('Subframe element <' + tag + '>');
      }
      return options !== undefined ? CALL_DOC_CREATE_ELEM(this, tag, options) : CALL_DOC_CREATE_ELEM(this, tag);
    });
  }
  const callCreateNs = bindNativeMethod(DOC_PROTO, 'createElementNS');
  if (DOC_PROTO && callCreateNs) {
    defineLockedValue(DOC_PROTO, 'createElementNS', function createGuardedElementNS(ns, qualifiedName, options) {
      const qn = \`\${qualifiedName}\`;
      const local = qn.includes(':') ? qn.split(':').pop() || qn : qn;
      if (NATIVE_RE_TEST_ST(FORBIDDEN_SUBFRAME_TAG_RE, NATIVE_STR_TRIM(local))) {
        rejectBlockedNetworkApi('Subframe element <' + qn + '>');
      }
      return options !== undefined ? callCreateNs(this, ns, qn, options) : callCreateNs(this, ns, qn);
    });
  }
  wrapHtmlSinkSetter(ELEM_PROTO, 'innerHTML');
  wrapHtmlSinkSetter(ELEM_PROTO, 'outerHTML');
  wrapHtmlSinkSetter(HTMLELEM_PROTO, 'innerHTML');
  wrapHtmlSinkSetter(HTMLELEM_PROTO, 'outerHTML');
  const shadowProto = typeof ShadowRoot === 'function' ? ShadowRoot.prototype : null;
  wrapHtmlSinkSetter(shadowProto, 'innerHTML');
  const callInsertAdj = bindNativeMethod(ELEM_PROTO, 'insertAdjacentHTML');
  if (ELEM_PROTO && callInsertAdj) {
    defineLockedValue(ELEM_PROTO, 'insertAdjacentHTML', function insertGuardedAdjacentHTML(pos, html) {
      const str = \`\${html}\`;
      if (NATIVE_RE_TEST_ST(FORBIDDEN_SUBFRAME_HTML_RE, str)) rejectBlockedNetworkApi('Subframe HTML injection');
      return callInsertAdj(this, pos, str);
    });
  }
  const rangeProto = typeof Range === 'function' ? Range.prototype : null;
  const callRangeFrag = bindNativeMethod(rangeProto, 'createContextualFragment');
  if (rangeProto && callRangeFrag) {
    defineLockedValue(rangeProto, 'createContextualFragment', function createGuardedContextualFragment(html) {
      const str = \`\${html}\`;
      if (NATIVE_RE_TEST_ST(FORBIDDEN_SUBFRAME_HTML_RE, str)) rejectBlockedNetworkApi('Subframe HTML injection');
      return callRangeFrag(this, str);
    });
  }
  if (DOC_PROTO) {
    for (const dw of ['write', 'writeln']) {
      if (dw in DOC_PROTO) defineLockedValue(DOC_PROTO, dw, () => rejectBlockedNetworkApi('document.' + dw));
    }
  }
  installSubframeInsertionGuard();
}
${buildRuntimeSubframeInsertionGuardSnippet()}
`;
}

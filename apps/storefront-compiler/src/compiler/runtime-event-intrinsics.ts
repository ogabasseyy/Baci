import { buildRuntimeDomPrimitivesSnippet } from './runtime-dom-primitives';
import { buildRuntimeNetworkLockdownSnippet } from './runtime-network-lockdown';

export function buildRuntimeEventIntrinsicsSnippet(): string {
  return `${buildRuntimeDomPrimitivesSnippet()}
${buildRuntimeNetworkLockdownSnippet()}
const merchantPreventedEvents = NATIVE_WEAKSET ? new NATIVE_WEAKSET() : null;
const boundaryPreventedEvents = NATIVE_WEAKSET ? new NATIVE_WEAKSET() : null;
const activePassiveEvents = NATIVE_WEAKSET ? new NATIVE_WEAKSET() : null;
const listenerRegistry = NATIVE_WEAKMAP ? new NATIVE_WEAKMAP() : null;

function cancelNavigationEvent(ev) {
  if (!ev || (typeof ev !== 'object' && typeof ev !== 'function')) return false;
  if (readTrustedProp(GET_EVENT_CANCELABLE, EVENT_PROTO, ev, 'cancelable') === false) return false;
  if (NATIVE_PREVENT_DEFAULT) {
    try { NATIVE_PREVENT_DEFAULT(ev); } catch { return false; }
    if (GET_EVENT_DEFAULT_PREVENTED && readTrustedProp(GET_EVENT_DEFAULT_PREVENTED, EVENT_PROTO, ev, 'defaultPrevented') !== true) {
      return false;
    }
  } else if (!EVENT_PROTO && typeof ev.preventDefault === 'function') {
    ev.preventDefault();
    if ('defaultPrevented' in ev && ev.defaultPrevented !== true) return false;
  } else {
    return false;
  }
  if (boundaryPreventedEvents && CALL_WEAKSET_ADD) {
    try { CALL_WEAKSET_ADD(boundaryPreventedEvents, ev); } catch {}
  }
  return true;
}

function wasMerchantPrevented(ev) {
  if (!ev || (typeof ev !== 'object' && typeof ev !== 'function')) return false;
  if (merchantPreventedEvents && CALL_WEAKSET_HAS) {
    try { if (CALL_WEAKSET_HAS(merchantPreventedEvents, ev)) return true; } catch {}
  }
  if (boundaryPreventedEvents && CALL_WEAKSET_HAS) {
    try { if (CALL_WEAKSET_HAS(boundaryPreventedEvents, ev)) return false; } catch {}
  }
  return readTrustedProp(GET_EVENT_DEFAULT_PREVENTED, EVENT_PROTO, ev, 'defaultPrevented') === true;
}

function recordEffectiveMerchantCancel(ev) {
  const isObj = ev && (typeof ev === 'object' || typeof ev === 'function');
  if (!isObj || readTrustedProp(GET_EVENT_CANCELABLE, EVENT_PROTO, ev, 'cancelable') !== true) {
    return NATIVE_PREVENT_DEFAULT ? NATIVE_PREVENT_DEFAULT(ev) : undefined;
  }
  if (activePassiveEvents && CALL_WEAKSET_HAS && CALL_WEAKSET_HAS(activePassiveEvents, ev)) {
    return NATIVE_PREVENT_DEFAULT ? NATIVE_PREVENT_DEFAULT(ev) : undefined;
  }
  const alreadyBoundary = !!(boundaryPreventedEvents && CALL_WEAKSET_HAS && CALL_WEAKSET_HAS(boundaryPreventedEvents, ev));
  const res = NATIVE_PREVENT_DEFAULT ? NATIVE_PREVENT_DEFAULT(ev) : undefined;
  if (alreadyBoundary || readTrustedProp(GET_EVENT_DEFAULT_PREVENTED, EVENT_PROTO, ev, 'defaultPrevented') === true) {
    if (merchantPreventedEvents && CALL_WEAKSET_ADD) {
      try { CALL_WEAKSET_ADD(merchantPreventedEvents, ev); } catch {}
    }
  }
  return res;
}

function wrapInlineClickProp(proto, prop) {
  if (!proto) return;
  const d = NATIVE_OBJ_GET_OWN_DESC(proto, prop);
  if (!d || !d.configurable || typeof d.get !== 'function' || typeof d.set !== 'function') return;
  const getFn = NATIVE_FN_CALL.bind(d.get);
  const setFn = NATIVE_FN_CALL.bind(d.set);
  const rawHandlers = NATIVE_WEAKMAP ? new NATIVE_WEAKMAP() : null;
  NATIVE_OBJ_DEF_PROP(proto, prop, {
    configurable: false,
    get: function getInlineHandler() {
      const currentNative = getFn(this);
      const saved = rawHandlers && CALL_WEAKMAP_GET ? CALL_WEAKMAP_GET(rawHandlers, this) : null;
      return saved && currentNative === saved.wrapped ? saved.callable : currentNative;
    },
    set: function setInlineHandler(fn) {
      const callable = typeof fn === 'function' ? fn : null;
      if (!callable) {
        if (rawHandlers && CALL_WEAKMAP_SET) { try { CALL_WEAKMAP_SET(rawHandlers, this, null); } catch {} }
        setFn(this, null);
        return;
      }
      const wrapped = function wrappedInlineClick(ev) {
        const ret = NATIVE_FN_CALL.call(callable, this, ev);
        if (ret === false && ev) recordEffectiveMerchantCancel(ev);
        return ret;
      };
      if (rawHandlers && CALL_WEAKMAP_SET) {
        try { CALL_WEAKMAP_SET(rawHandlers, this, { callable, wrapped }); } catch {}
      }
      setFn(this, wrapped);
    },
  });
}

function lockDomBoundaryIntrinsics(initialOrigin) {
  NATIVE_OBJ_DEF_PROP(window, 'open', { configurable: false, writable: false, value: () => null });
  lockClientNetworkIntrinsics(
    typeof initialOrigin === 'string' && initialOrigin.length > 0
      ? initialOrigin
      : typeof window.location?.origin === 'string'
        ? window.location.origin
        : ''
  );
  try { NATIVE_OBJ_DEF_PROP(window, 'cookieStore', { configurable: false, writable: false, value: undefined }); } catch {}
  if (WIN_PROTO && 'cookieStore' in WIN_PROTO) {
    try { NATIVE_OBJ_DEF_PROP(WIN_PROTO, 'cookieStore', { configurable: false, get: () => undefined }); } catch {}
  }
  const htmlDocProto = typeof HTMLDocument === 'function' ? HTMLDocument.prototype : null;
  if (htmlDocProto) {
    try { NATIVE_OBJ_DEF_PROP(htmlDocProto, 'cookie', { configurable: false, get: () => '', set: () => true }); } catch {}
  }
  if (DOC_PROTO) {
    try { NATIVE_OBJ_DEF_PROP(DOC_PROTO, 'cookie', { configurable: false, get: () => '', set: () => true }); } catch {}
  }
  if (typeof document !== 'undefined' && document) {
    try { NATIVE_OBJ_DEF_PROP(document, 'cookie', { configurable: false, get: () => '', set: () => true }); } catch {}
  }
  for (const legacyAcc of ['__lookupGetter__', '__lookupSetter__', '__defineGetter__', '__defineSetter__']) {
    if (legacyAcc in Object.prototype) {
      try { NATIVE_OBJ_DEF_PROP(Object.prototype, legacyAcc, { configurable: false, writable: false, value: () => undefined }); } catch {}
    }
  }
  lockOpenShadowIntrinsic();
  if (EVENT_TARGET_PROTO && CALL_ET_ADD && CALL_ET_REMOVE && listenerRegistry && CALL_WEAKMAP_GET && CALL_WEAKMAP_SET) {
    const isSignalAborted = (sig) => {
      if (!sig || (typeof sig !== 'object' && typeof sig !== 'function')) return false;
      return readTrustedProp(GET_SIGNAL_ABORTED, ABORT_SIG_PROTO, sig, 'aborted') === true;
    };
    NATIVE_OBJ_DEF_PROP(EVENT_TARGET_PROTO, 'addEventListener', {
      configurable: false,
      writable: false,
      value: function addEventListener(type, listener, options) {
        const typeStr = \`\${type}\`;
        let cap = false;
        let hasPassive = false;
        let isPassive = false;
        let isOnce = false;
        let hasSignal = false;
        let sig = undefined;
        if (options && (typeof options === 'object' || typeof options === 'function')) {
          cap = !!options.capture;
          const rawOnce = options.once;
          if (rawOnce !== undefined) isOnce = !!rawOnce;
          const rawPassive = options.passive;
          if (rawPassive !== undefined) { hasPassive = true; isPassive = !!rawPassive; }
          const rawSig = options.signal;
          if (rawSig !== undefined) { hasSignal = true; sig = rawSig; }
        } else {
          cap = !!options;
        }
        const normOpts = NATIVE_OBJ_CREATE(null);
        normOpts.capture = cap;
        if (hasPassive) normOpts.passive = isPassive;
        if (isOnce) normOpts.once = true;
        if (hasSignal) normOpts.signal = sig;
        if (!listener || (typeof listener !== 'function' && typeof listener !== 'object')) {
          return CALL_ET_ADD(this, typeStr, listener, normOpts);
        }
        if (hasSignal && isSignalAborted(sig)) {
          return CALL_ET_ADD(this, typeStr, listener, normOpts);
        }
        let byListener = CALL_WEAKMAP_GET(listenerRegistry, this);
        if (!byListener) { byListener = new NATIVE_WEAKMAP(); CALL_WEAKMAP_SET(listenerRegistry, this, byListener); }
        let byKey = CALL_WEAKMAP_GET(byListener, listener);
        if (!byKey) { byKey = NATIVE_OBJ_CREATE(null); CALL_WEAKMAP_SET(byListener, listener, byKey); }
        const key = (cap ? '1:' : '0:') + typeStr;
        let existing = byKey[key];
        if (existing && existing.signal && isSignalAborted(existing.signal)) {
          delete byKey[key];
          existing = null;
        }
        if (existing) return CALL_ET_ADD(this, typeStr, existing.wrapped, normOpts);
        const entry = {
          signal: hasSignal ? sig : null,
          wrapped: function canonicalListener(ev) {
            if (isOnce && byKey[key] === entry) delete byKey[key];
            const markPassive = isPassive && ev && (typeof ev === 'object' || typeof ev === 'function') && activePassiveEvents && CALL_WEAKSET_ADD && CALL_WEAKSET_DEL;
            if (markPassive) { try { CALL_WEAKSET_ADD(activePassiveEvents, ev); } catch {} }
            try {
              if (typeof listener === 'function') return NATIVE_FN_CALL.call(listener, this, ev);
              const he = listener.handleEvent;
              if (typeof he === 'function') return NATIVE_FN_CALL.call(he, listener, ev);
            } finally {
              if (markPassive) { try { CALL_WEAKSET_DEL(activePassiveEvents, ev); } catch {} }
            }
          },
        };
        const addRes = CALL_ET_ADD(this, typeStr, entry.wrapped, normOpts);
        byKey[key] = entry;
        return addRes;
      },
    });
    NATIVE_OBJ_DEF_PROP(EVENT_TARGET_PROTO, 'removeEventListener', {
      configurable: false,
      writable: false,
      value: function removeEventListener(type, listener, options) {
        const typeStr = \`\${type}\`;
        const cap =
          options && (typeof options === 'object' || typeof options === 'function')
            ? !!options.capture
            : !!options;
        if (listener && (typeof listener === 'function' || typeof listener === 'object')) {
          const byListener = CALL_WEAKMAP_GET(listenerRegistry, this);
          const byKey = byListener ? CALL_WEAKMAP_GET(byListener, listener) : null;
          const key = (cap ? '1:' : '0:') + typeStr;
          const entry = byKey ? byKey[key] : null;
          if (entry) {
            delete byKey[key];
            return CALL_ET_REMOVE(this, typeStr, entry.wrapped, cap);
          }
        }
        return CALL_ET_REMOVE(this, typeStr, listener, cap);
      },
    });
  }
  if (EVENT_PROTO && NATIVE_PREVENT_DEFAULT && merchantPreventedEvents && CALL_WEAKSET_ADD && CALL_WEAKSET_HAS) {
    NATIVE_OBJ_DEF_PROP(EVENT_PROTO, 'preventDefault', {
      configurable: false,
      writable: false,
      value: function preventDefault() { return recordEffectiveMerchantCancel(this); },
    });
    if (GET_EVENT_DEFAULT_PREVENTED) {
      NATIVE_OBJ_DEF_PROP(EVENT_PROTO, 'defaultPrevented', {
        configurable: false,
        get: function defaultPrevented() {
          if (this && (typeof this === 'object' || typeof this === 'function')) {
            try {
              if (CALL_WEAKSET_HAS(merchantPreventedEvents, this)) return true;
              if (CALL_WEAKSET_HAS(boundaryPreventedEvents, this)) return false;
            } catch {}
          }
          return GET_EVENT_DEFAULT_PREVENTED(this);
        },
      });
    }
    const rvDesc = NATIVE_OBJ_GET_OWN_DESC(EVENT_PROTO, 'returnValue');
    if (rvDesc && rvDesc.configurable && typeof rvDesc.get === 'function') {
      const getRv = NATIVE_FN_CALL.bind(rvDesc.get);
      NATIVE_OBJ_DEF_PROP(EVENT_PROTO, 'returnValue', {
        configurable: false,
        get: function returnValue() {
          if (this && (typeof this === 'object' || typeof this === 'function')) {
            try {
              if (CALL_WEAKSET_HAS(merchantPreventedEvents, this)) return false;
              if (CALL_WEAKSET_HAS(boundaryPreventedEvents, this)) return true;
            } catch {}
          }
          return getRv(this);
        },
        set: function setReturnValue(v) { if (!v) recordEffectiveMerchantCancel(this); },
      });
    }
  }
  wrapInlineClickProp(ELEM_PROTO, 'onclick');
  wrapInlineClickProp(ELEM_PROTO, 'onauxclick');
  wrapInlineClickProp(ELEM_PROTO, 'onsubmit');
  wrapInlineClickProp(HTMLELEM_PROTO, 'onclick');
  wrapInlineClickProp(HTMLELEM_PROTO, 'onauxclick');
  wrapInlineClickProp(HTMLELEM_PROTO, 'onsubmit');
  wrapInlineClickProp(HTMLFORM_PROTO, 'onsubmit');
  wrapInlineClickProp(SVGELEM_PROTO, 'onclick');
  wrapInlineClickProp(SVGELEM_PROTO, 'onauxclick');
  wrapInlineClickProp(DOC_PROTO, 'onclick');
  wrapInlineClickProp(DOC_PROTO, 'onauxclick');
  wrapInlineClickProp(DOC_PROTO, 'onsubmit');
  wrapInlineClickProp(WIN_PROTO, 'onclick');
  wrapInlineClickProp(WIN_PROTO, 'onauxclick');
  wrapInlineClickProp(WIN_PROTO, 'onsubmit');
  wrapInlineClickProp(window, 'onclick');
  wrapInlineClickProp(window, 'onauxclick');
  wrapInlineClickProp(window, 'onsubmit');
}
`;
}

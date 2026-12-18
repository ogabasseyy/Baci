export function buildRuntimeDomPrimitivesSnippet(): string {
  return `
const NATIVE_OBJ_CREATE = Object.create;
const NATIVE_OBJ_DEF_PROP = Object.defineProperty;
const NATIVE_OBJ_GET_OWN_DESC = Object.getOwnPropertyDescriptor;
const NATIVE_FN_CALL = Function.prototype.call;
const NATIVE_URL = URL;
const NATIVE_STR_SLICE = NATIVE_FN_CALL.bind(String.prototype.slice);
const NATIVE_STR_TO_LOWER = NATIVE_FN_CALL.bind(String.prototype.toLowerCase);
const NATIVE_STR_TRIM = NATIVE_FN_CALL.bind(String.prototype.trim);
const NATIVE_WEAKSET = typeof WeakSet === 'function' ? WeakSet : null;
const NATIVE_WEAKMAP = typeof WeakMap === 'function' ? WeakMap : null;
const NATIVE_MSG_CHANNEL = typeof MessageChannel === 'function' ? MessageChannel : null;
const RAW_SET_TIMEOUT = typeof setTimeout === 'function' ? setTimeout : null;
const RAW_QUEUE_MICROTASK = typeof queueMicrotask === 'function' ? queueMicrotask : null;
const NATIVE_PROMISE_RESOLVE = Promise.resolve.bind(Promise);
const CALL_PROMISE_THEN = NATIVE_FN_CALL.bind(Promise.prototype.then);

function bindNativeMethod(proto, prop) {
  if (!proto) return null;
  try {
    const fn = proto[prop];
    return typeof fn === 'function' ? NATIVE_FN_CALL.bind(fn) : null;
  } catch { return null; }
}

function bindNativeGetter(proto, prop) {
  if (!proto) return null;
  try {
    const desc = NATIVE_OBJ_GET_OWN_DESC(proto, prop);
    return desc && typeof desc.get === 'function' ? NATIVE_FN_CALL.bind(desc.get) : null;
  } catch { return null; }
}

function bindNativeSetter(proto, prop) {
  if (!proto) return null;
  try {
    const desc = NATIVE_OBJ_GET_OWN_DESC(proto, prop);
    return desc && typeof desc.set === 'function' ? NATIVE_FN_CALL.bind(desc.set) : null;
  } catch { return null; }
}

function readTrustedProp(getter, proto, obj, prop) {
  if (!obj || (typeof obj !== 'object' && typeof obj !== 'function')) return undefined;
  if (getter) {
    try { return getter(obj); } catch { if (proto) return undefined; }
  }
  return proto ? undefined : obj[prop];
}

function asTrustedString(val) { return typeof val === 'string' ? val : ''; }

function hasHttpOriginPrefix(val) {
  if (typeof val !== 'string' || val.length < 8) return false;
  const lower = NATIVE_STR_TO_LOWER(val);
  return NATIVE_STR_SLICE(lower, 0, 8) === 'https://' || NATIVE_STR_SLICE(lower, 0, 7) === 'http://';
}

function isHttpProtocol(val) {
  if (typeof val !== 'string') return false;
  const lower = NATIVE_STR_TO_LOWER(val);
  return lower === 'https:' || lower === 'http:';
}

const MSG_PORT_PROTO = typeof MessagePort !== 'undefined' ? MessagePort.prototype : null;
const CALL_PORT_POST = bindNativeMethod(MSG_PORT_PROTO, 'postMessage');
const CALL_PORT_CLOSE = bindNativeMethod(MSG_PORT_PROTO, 'close');
const SET_PORT_ONMESSAGE = bindNativeSetter(MSG_PORT_PROTO, 'onmessage');

function schedulePostDispatchTask(cb) {
  if (NATIVE_MSG_CHANNEL) {
    try {
      const ch = new NATIVE_MSG_CHANNEL();
      const onTick = () => {
        try {
          if (CALL_PORT_CLOSE) { CALL_PORT_CLOSE(ch.port1); CALL_PORT_CLOSE(ch.port2); }
          else { ch.port1.close(); ch.port2.close(); }
        } catch {}
        cb();
      };
      if (SET_PORT_ONMESSAGE) SET_PORT_ONMESSAGE(ch.port1, onTick);
      else ch.port1.onmessage = onTick;
      if (CALL_PORT_POST) CALL_PORT_POST(ch.port2, null);
      else ch.port2.postMessage(null);
      return;
    } catch {}
  }
  if (RAW_SET_TIMEOUT) { RAW_SET_TIMEOUT(cb, 0); return; }
  if (RAW_QUEUE_MICROTASK) { RAW_QUEUE_MICROTASK(cb); return; }
  CALL_PROMISE_THEN(NATIVE_PROMISE_RESOLVE(undefined), cb);
}

const EVENT_TARGET_PROTO = typeof EventTarget !== 'undefined' ? EventTarget.prototype : null;
const EVENT_PROTO = typeof Event !== 'undefined' ? Event.prototype : null;
const ABORT_SIG_PROTO = typeof AbortSignal !== 'undefined' ? AbortSignal.prototype : null;
const MOUSE_EVENT_PROTO = typeof MouseEvent !== 'undefined' ? MouseEvent.prototype : null;
const NAV_EVENT_PROTO = typeof NavigateEvent !== 'undefined' ? NavigateEvent.prototype : null;
const NAV_DEST_PROTO = typeof NavigationDestination !== 'undefined' ? NavigationDestination.prototype : null;
const URL_PROTO = NATIVE_URL ? NATIVE_URL.prototype : null;
const ELEM_PROTO = typeof Element !== 'undefined' ? Element.prototype : null;
const HTMLELEM_PROTO = typeof HTMLElement !== 'undefined' ? HTMLElement.prototype : null;
const HTMLFORM_PROTO = typeof HTMLFormElement !== 'undefined' ? HTMLFormElement.prototype : null;
const SVGELEM_PROTO = typeof SVGElement !== 'undefined' ? SVGElement.prototype : null;
const DOC_PROTO = typeof Document !== 'undefined' ? Document.prototype : null;
const WIN_PROTO = typeof Window !== 'undefined' ? Window.prototype : null;
const NODE_PROTO = typeof Node !== 'undefined' ? Node.prototype : null;

const CALL_WEAKSET_ADD = bindNativeMethod(NATIVE_WEAKSET ? NATIVE_WEAKSET.prototype : null, 'add');
const CALL_WEAKSET_HAS = bindNativeMethod(NATIVE_WEAKSET ? NATIVE_WEAKSET.prototype : null, 'has');
const CALL_WEAKSET_DEL = bindNativeMethod(NATIVE_WEAKSET ? NATIVE_WEAKSET.prototype : null, 'delete');
const CALL_WEAKMAP_GET = bindNativeMethod(NATIVE_WEAKMAP ? NATIVE_WEAKMAP.prototype : null, 'get');
const CALL_WEAKMAP_SET = bindNativeMethod(NATIVE_WEAKMAP ? NATIVE_WEAKMAP.prototype : null, 'set');
const CALL_ET_ADD = bindNativeMethod(EVENT_TARGET_PROTO, 'addEventListener');
const CALL_ET_REMOVE = bindNativeMethod(EVENT_TARGET_PROTO, 'removeEventListener');

const NATIVE_PREVENT_DEFAULT = bindNativeMethod(EVENT_PROTO, 'preventDefault');
const NATIVE_STOP_PROP = bindNativeMethod(EVENT_PROTO, 'stopPropagation');
const NATIVE_STOP_IMM_PROP = bindNativeMethod(EVENT_PROTO, 'stopImmediatePropagation');
const CALL_COMPOSED_PATH = bindNativeMethod(EVENT_PROTO, 'composedPath');
const GET_EVENT_CANCELABLE = bindNativeGetter(EVENT_PROTO, 'cancelable');
const GET_EVENT_DEFAULT_PREVENTED = bindNativeGetter(EVENT_PROTO, 'defaultPrevented');
const GET_EVENT_TARGET = bindNativeGetter(EVENT_PROTO, 'target');
const GET_EVENT_TYPE = bindNativeGetter(EVENT_PROTO, 'type');
const GET_MOUSE_BUTTON = bindNativeGetter(MOUSE_EVENT_PROTO, 'button');
const GET_MOUSE_META = bindNativeGetter(MOUSE_EVENT_PROTO, 'metaKey');
const GET_MOUSE_CTRL = bindNativeGetter(MOUSE_EVENT_PROTO, 'ctrlKey');
const GET_MOUSE_SHIFT = bindNativeGetter(MOUSE_EVENT_PROTO, 'shiftKey');
const GET_MOUSE_ALT = bindNativeGetter(MOUSE_EVENT_PROTO, 'altKey');
const GET_NAV_HASH_CHANGE = bindNativeGetter(NAV_EVENT_PROTO, 'hashChange');
const GET_NAV_DESTINATION = bindNativeGetter(NAV_EVENT_PROTO, 'destination');
const GET_NAV_DEST_URL = bindNativeGetter(NAV_DEST_PROTO, 'url');
const GET_URL_ORIGIN = bindNativeGetter(URL_PROTO, 'origin');
const GET_URL_PROTOCOL = bindNativeGetter(URL_PROTO, 'protocol');
const GET_URL_PATHNAME = bindNativeGetter(URL_PROTO, 'pathname');
const GET_URL_HREF = bindNativeGetter(URL_PROTO, 'href');
const GET_ELEM_TAG_NAME = bindNativeGetter(ELEM_PROTO, 'tagName');
const GET_NODE_PARENT = bindNativeGetter(NODE_PROTO, 'parentNode');
const GET_NODE_BASE_URI = bindNativeGetter(NODE_PROTO, 'baseURI');
const CALL_ELEM_GET_ATTR = bindNativeMethod(ELEM_PROTO, 'getAttribute');
const CALL_ELEM_GET_ATTR_NS = bindNativeMethod(ELEM_PROTO, 'getAttributeNS');
const CALL_ELEM_SET_ATTR = bindNativeMethod(ELEM_PROTO, 'setAttribute');
const CALL_ELEM_ATTACH_SHADOW = bindNativeMethod(ELEM_PROTO, 'attachShadow');
const CALL_HTMLELEM_CLICK = bindNativeMethod(HTMLELEM_PROTO, 'click');
const CALL_DOC_CREATE_ELEM = bindNativeMethod(DOC_PROTO, 'createElement');
const CALL_DOC_GET_ELEM_BY_ID = bindNativeMethod(DOC_PROTO, 'getElementById');
const GET_DOC_READY_STATE = bindNativeGetter(DOC_PROTO, 'readyState');
const GET_NODE_TEXT_CONTENT = bindNativeGetter(NODE_PROTO, 'textContent');
const GET_SIGNAL_ABORTED = bindNativeGetter(ABORT_SIG_PROTO, 'aborted');

function readTrustedElementById(id) {
  if (typeof document === 'undefined' || !document) return null;
  if (CALL_DOC_GET_ELEM_BY_ID) {
    try { return CALL_DOC_GET_ELEM_BY_ID(document, id); } catch { if (DOC_PROTO) return null; }
  }
  return !DOC_PROTO && typeof document.getElementById === 'function' ? document.getElementById(id) : null;
}

function readTrustedStateJson() {
  const el = readTrustedElementById('__BACI_STOREFRONT_STATE__');
  if (!el) return '';
  const txt = readTrustedProp(GET_NODE_TEXT_CONTENT, NODE_PROTO, el, 'textContent');
  return typeof txt === 'string' ? txt : '';
}

async function resolveTrustedRootElement() {
  let root = readTrustedElementById('root');
  if (!root && typeof document !== 'undefined' && readTrustedProp(GET_DOC_READY_STATE, DOC_PROTO, document, 'readyState') === 'loading') {
    await new Promise((resolve) => {
      if (CALL_ET_ADD) { try { CALL_ET_ADD(document, 'DOMContentLoaded', resolve, { once: true }); return; } catch {} }
      if (!EVENT_TARGET_PROTO && typeof document.addEventListener === 'function') { document.addEventListener('DOMContentLoaded', resolve, { once: true }); return; }
      resolve(undefined);
    });
    root = readTrustedElementById('root');
  }
  return root;
}

function lockOpenShadowIntrinsic() {
  if (!ELEM_PROTO || !CALL_ELEM_ATTACH_SHADOW) return;
  NATIVE_OBJ_DEF_PROP(ELEM_PROTO, 'attachShadow', {
    configurable: false,
    writable: false,
    value: function attachOpenShadow(init) {
      const rawInit = init && (typeof init === 'object' || typeof init === 'function') ? init : null;
      const safeInit = NATIVE_OBJ_CREATE(null);
      if (rawInit) {
        // Read forwarded ShadowRootInit dictionary members in Web IDL lexicographical order
        const clonable = rawInit.clonable;
        const customElementRegistry = rawInit.customElementRegistry;
        const delegatesFocus = rawInit.delegatesFocus;
        const serializable = rawInit.serializable;
        const slotAssignment = rawInit.slotAssignment;
        if (clonable !== undefined) safeInit.clonable = !!clonable;
        if (customElementRegistry !== undefined) safeInit.customElementRegistry = customElementRegistry;
        if (delegatesFocus !== undefined) safeInit.delegatesFocus = !!delegatesFocus;
        safeInit.mode = 'open';
        if (serializable !== undefined) safeInit.serializable = !!serializable;
        if (slotAssignment !== undefined) safeInit.slotAssignment = slotAssignment;
      } else {
        safeInit.mode = 'open';
      }
      return CALL_ELEM_ATTACH_SHADOW(this, safeInit);
    },
  });
}
`;
}

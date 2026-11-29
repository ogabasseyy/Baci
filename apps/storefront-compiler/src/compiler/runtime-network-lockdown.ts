import { buildRuntimeStorageLockdownSnippet } from './runtime-storage-lockdown-snippet';

export function buildRuntimeNetworkLockdownSnippet(): string {
  return `
${buildRuntimeStorageLockdownSnippet()}
const RAW_CLIENT_FETCH =
  typeof window !== 'undefined' && typeof window.fetch === 'function'
    ? NATIVE_FN_CALL.bind(window.fetch, window)
    : typeof fetch === 'function'
      ? fetch
      : null;
const NATIVE_REQUEST = typeof Request === 'function' ? Request : null;
const REQ_PROTO = NATIVE_REQUEST ? NATIVE_REQUEST.prototype : null;
const GET_REQ_URL = bindNativeGetter(REQ_PROTO, 'url');
const GET_REQ_METHOD = bindNativeGetter(REQ_PROTO, 'method');
const GET_REQ_HEADERS = bindNativeGetter(REQ_PROTO, 'headers');
const GET_REQ_SIGNAL = bindNativeGetter(REQ_PROTO, 'signal');
const GET_REQ_BODY = bindNativeGetter(REQ_PROTO, 'body');
const GET_REQ_BODY_USED = bindNativeGetter(REQ_PROTO, 'bodyUsed');
const CALL_REQ_ARRAY_BUF = bindNativeMethod(REQ_PROTO, 'arrayBuffer');
const STREAM_PROTO_NET = typeof ReadableStream === 'function' ? ReadableStream.prototype : null;
const GET_STREAM_LOCKED_NET = bindNativeGetter(STREAM_PROTO_NET, 'locked');
const GET_URL_HREF_NET = bindNativeGetter(URL_PROTO, 'href');
const GET_URL_ORIGIN_NET = bindNativeGetter(URL_PROTO, 'origin');
const GET_URL_PATH_NET = bindNativeGetter(URL_PROTO, 'pathname');
const GET_URL_PROTO_NET = bindNativeGetter(URL_PROTO, 'protocol');
const NATIVE_PROMISE_REJECT = Promise.reject.bind(Promise);
const NATIVE_TYPE_ERR = TypeError;

function rejectBlockedNetworkApi(apiName) {
  throw new NATIVE_TYPE_ERR(apiName + ' is disabled in isolated storefront runtime');
}

function createGuardedStorefrontFetch(initialOrigin) {
  const normInitialOrigin =
    typeof initialOrigin === 'string' && hasHttpOriginPrefix(initialOrigin)
      ? NATIVE_STR_TO_LOWER(initialOrigin)
      : '';
  return function guardedStorefrontFetch(input, init) {
    if (!RAW_CLIENT_FETCH) {
      return NATIVE_PROMISE_REJECT(new NATIVE_TYPE_ERR('Fetch API unavailable'));
    }
    let rawUrl = '';
    let isReqInput = false;
    if (typeof input === 'string') {
      rawUrl = input;
    } else if (input && typeof input === 'object') {
      const asUrlHref = readTrustedProp(GET_URL_HREF_NET, URL_PROTO, input, 'href');
      if (typeof asUrlHref === 'string' && asUrlHref.length > 0) {
        rawUrl = asUrlHref;
      } else {
        const asReqUrl = readTrustedProp(GET_REQ_URL, REQ_PROTO, input, 'url');
        if (typeof asReqUrl === 'string' && asReqUrl.length > 0) {
          rawUrl = asReqUrl;
          isReqInput = true;
        }
      }
    }
    if (!rawUrl) {
      return NATIVE_PROMISE_REJECT(new NATIVE_TYPE_ERR('Unsupported fetch input'));
    }
    const base = normInitialOrigin || 'https://storefront.baci.internal';
    let parsed;
    try {
      parsed = new NATIVE_URL(rawUrl, base);
    } catch {
      return NATIVE_PROMISE_REJECT(new NATIVE_TYPE_ERR('Invalid fetch URL'));
    }
    const proto = asTrustedString(readTrustedProp(GET_URL_PROTO_NET, URL_PROTO, parsed, 'protocol'));
    if (!isHttpProtocol(proto)) {
      return NATIVE_PROMISE_REJECT(new NATIVE_TYPE_ERR('Blocked non-HTTP fetch URL'));
    }
    const targetOrigin = NATIVE_STR_TO_LOWER(
      asTrustedString(readTrustedProp(GET_URL_ORIGIN_NET, URL_PROTO, parsed, 'origin'))
    );
    const targetPath = asTrustedString(readTrustedProp(GET_URL_PATH_NET, URL_PROTO, parsed, 'pathname'));
    const targetHref = asTrustedString(readTrustedProp(GET_URL_HREF_NET, URL_PROTO, parsed, 'href'));
    const rawMethod =
      init && typeof init === 'object' && init.method !== undefined
        ? \`\${init.method}\`
        : asTrustedString(readTrustedProp(GET_REQ_METHOD, REQ_PROTO, input, 'method')) || 'GET';
    const normMethod = NATIVE_STR_TO_LOWER(NATIVE_STR_TRIM(rawMethod));
    const isSameOrigin = targetOrigin === base;
    if (isSameOrigin) {
      if ((normMethod !== 'get' && normMethod !== 'head') || targetPath !== '/_baci/catalog') {
        return NATIVE_PROMISE_REJECT(
          new NATIVE_TYPE_ERR('Same-origin credentialed storefront API access is forbidden')
        );
      }
    }
    const safeInit = {
      method: normMethod === 'head' ? 'HEAD' : isSameOrigin ? 'GET' : rawMethod,
      credentials: 'omit',
      redirect: 'error',
    };
    const hdrs =
      init && typeof init === 'object' && init.headers !== undefined
        ? init.headers
        : readTrustedProp(GET_REQ_HEADERS, REQ_PROTO, input, 'headers');
    if (hdrs !== undefined) safeInit.headers = hdrs;
    const sig =
      init && typeof init === 'object' && init.signal !== undefined
        ? init.signal
        : readTrustedProp(GET_REQ_SIGNAL, REQ_PROTO, input, 'signal');
    if (sig !== undefined) safeInit.signal = sig;
    if (!isSameOrigin && normMethod !== 'get' && normMethod !== 'head') {
      const hasInitBody = !!(init && typeof init === 'object' && init.body !== undefined);
      if (hasInitBody) {
        safeInit.body = init.body;
        let isStreamBody = false;
        if (safeInit.body && typeof safeInit.body === 'object') {
          if (GET_STREAM_LOCKED_NET) {
            try { GET_STREAM_LOCKED_NET(safeInit.body); isStreamBody = true; } catch {}
          } else if (typeof safeInit.body.getReader === 'function') {
            isStreamBody = true;
          }
        }
        if (isStreamBody) safeInit.duplex = 'half';
      } else if (isReqInput) {
        if (readTrustedProp(GET_REQ_BODY_USED, REQ_PROTO, input, 'bodyUsed') === true) {
          return NATIVE_PROMISE_REJECT(new NATIVE_TYPE_ERR('Request body is already used'));
        }
        const reqBody = readTrustedProp(GET_REQ_BODY, REQ_PROTO, input, 'body');
        if (reqBody !== null && CALL_REQ_ARRAY_BUF) {
          return CALL_PROMISE_THEN(CALL_REQ_ARRAY_BUF(input), (buf) => {
            safeInit.body = buf;
            return RAW_CLIENT_FETCH(targetHref, safeInit);
          });
        }
        if (reqBody !== undefined && reqBody !== null) {
          safeInit.body = reqBody;
          safeInit.duplex = 'half';
        }
      }
    }
    return RAW_CLIENT_FETCH(targetHref, safeInit);
  };
}

function lockClientNetworkIntrinsics(initialOrigin) {
  lockClientStorageIntrinsics();
  const safeFetch = createGuardedStorefrontFetch(initialOrigin);
  try { NATIVE_OBJ_DEF_PROP(window, 'fetch', { configurable: false, writable: false, value: safeFetch }); } catch {}
  try { NATIVE_OBJ_DEF_PROP(globalThis, 'fetch', { configurable: false, writable: false, value: safeFetch }); } catch {}
  for (const api of [
    'XMLHttpRequest',
    'EventSource',
    'WebSocket',
    'BroadcastChannel',
    'SharedWorker',
    'Worker',
    'RTCPeerConnection',
    'webkitRTCPeerConnection',
    'mozRTCPeerConnection',
    'RTCDataChannel',
    'WebTransport',
  ]) {
    const blockedCtor = function blockedTransport() { rejectBlockedNetworkApi(api); };
    try {
      if (typeof globalThis[api] === 'function' && globalThis[api].prototype) {
        const p = globalThis[api].prototype;
        for (const m of ['open', 'send', 'postMessage', 'createOffer', 'createAnswer', 'createDataChannel', 'setConfiguration', 'addIceCandidate']) {
          if (m in p) {
            try { NATIVE_OBJ_DEF_PROP(p, m, { configurable: false, writable: false, value: () => rejectBlockedNetworkApi(api) }); } catch {}
          }
        }
      }
    } catch {}
    try { NATIVE_OBJ_DEF_PROP(window, api, { configurable: false, writable: false, value: blockedCtor }); } catch {}
    try { NATIVE_OBJ_DEF_PROP(globalThis, api, { configurable: false, writable: false, value: blockedCtor }); } catch {}
  }
  const navProto = typeof Navigator === 'function' ? Navigator.prototype : null;
  if (navProto && 'sendBeacon' in navProto) {
    try { NATIVE_OBJ_DEF_PROP(navProto, 'sendBeacon', { configurable: false, writable: false, value: () => false }); } catch {}
  }
  if (typeof navigator === 'object' && navigator) {
    try { NATIVE_OBJ_DEF_PROP(navigator, 'sendBeacon', { configurable: false, writable: false, value: () => false }); } catch {}
  }
  for (const frameCtor of ['HTMLIFrameElement', 'HTMLFrameElement', 'HTMLObjectElement']) {
    const fp = typeof globalThis[frameCtor] === 'function' ? globalThis[frameCtor].prototype : null;
    if (fp) {
      for (const acc of ['contentWindow', 'contentDocument']) {
        if (acc in fp) {
          try { NATIVE_OBJ_DEF_PROP(fp, acc, { configurable: false, get: () => null }); } catch {}
        }
      }
    }
  }
  const anchorProto = typeof HTMLAnchorElement === 'function' ? HTMLAnchorElement.prototype : null;
  if (anchorProto && 'ping' in anchorProto) {
    try { NATIVE_OBJ_DEF_PROP(anchorProto, 'ping', { configurable: false, get: () => '', set: () => {} }); } catch {}
  }
}
`;
}

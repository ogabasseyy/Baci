import { buildFramedBridgeDispatchersSnippet } from './framed-bridge-dispatchers-snippet';

export function buildFramedHostPortSnippet(
  previewOrigin?: string,
  hostOrigin?: string,
  mode: 'composable' | 'full-code' = 'composable'
): string {
  const allowPublishedHost = mode === 'composable';
  const allowedOrigins = Array.from(
    new Set([
      'https://usebaci.com',
      ...(previewOrigin ? [previewOrigin] : []),
      ...(allowPublishedHost && hostOrigin ? [hostOrigin] : []),
    ])
  );
  return `
const ALLOWED_HOST_ORIGINS = new Set(${JSON.stringify(allowedOrigins)});
const TRUSTED_HOST_ORIGIN = ${JSON.stringify(hostOrigin ?? '')};
const ALLOW_PUBLISHED_HOST_CONNECT = ${JSON.stringify(allowPublishedHost)};
const HAS_MESSAGE_PORT_CTOR = typeof MessagePort !== 'undefined' && Boolean(MessagePort?.prototype);
const bindFn = (fn) => (typeof fn === 'function' ? Function.prototype.call.bind(fn) : null);
const CALL_HOST_PORT_POST = HAS_MESSAGE_PORT_CTOR ? bindFn(MessagePort.prototype.postMessage) : null;
const CALL_HOST_PORT_START = HAS_MESSAGE_PORT_CTOR ? bindFn(MessagePort.prototype.start) : null;
const HOST_PORT_ONMSG_SET = HAS_MESSAGE_PORT_CTOR
  ? bindFn(Object.getOwnPropertyDescriptor(MessagePort.prototype, 'onmessage')?.set)
  : null;
const HOST_PORT_ADD_LISTENER = HAS_MESSAGE_PORT_CTOR ? bindFn(MessagePort.prototype.addEventListener) : null;
const msgGetter = (prop) =>
  typeof MessageEvent !== 'undefined' && MessageEvent?.prototype
    ? bindFn(Object.getOwnPropertyDescriptor(MessageEvent.prototype, prop)?.get)
    : null;
const GET_MSG_DATA = msgGetter('data');
const GET_MSG_ORIGIN = msgGetter('origin');
const GET_MSG_SOURCE = msgGetter('source');
const GET_MSG_PORTS = msgGetter('ports');
const readMsgField = (ev, getter, prop) => {
  if (getter) { try { return getter(ev); } catch {} }
  return ev?.[prop];
};
const HOST_MAP_GET = bindFn(Map.prototype.get);
const HOST_MAP_SET = bindFn(Map.prototype.set);
const HOST_MAP_DELETE = bindFn(Map.prototype.delete);
const HOST_MAP_SIZE = bindFn(Object.getOwnPropertyDescriptor(Map.prototype, 'size')?.get) || ((m) => m.size);
const HOST_SET_HAS = bindFn(Set.prototype.has);
const SAFE_SET_TIMEOUT = typeof setTimeout === 'function' ? setTimeout : null;
const SAFE_CLEAR_TIMEOUT = typeof clearTimeout === 'function' ? clearTimeout : null;
const SAFE_RANDOM_UUID = typeof crypto !== 'undefined' ? bindFn(crypto.randomUUID) : null;

let hostPort = null;
let hostPortFallbackPost = null;
function postHostPortMsg(port, payload) {
  if (!port) return;
  if (CALL_HOST_PORT_POST) {
    try { CALL_HOST_PORT_POST(port, payload); } catch {}
    return;
  }
  if (!HAS_MESSAGE_PORT_CTOR && typeof hostPortFallbackPost === 'function') {
    try { hostPortFallbackPost(payload); } catch {}
  }
}
function attachHostPortHandler(port, handler) {
  if (HOST_PORT_ONMSG_SET) HOST_PORT_ONMSG_SET(port, handler);
  else if (HOST_PORT_ADD_LISTENER) HOST_PORT_ADD_LISTENER(port, 'message', handler);
  else if (!HAS_MESSAGE_PORT_CTOR) port.onmessage = handler;
  if (CALL_HOST_PORT_START) CALL_HOST_PORT_START(port);
  else if (!HAS_MESSAGE_PORT_CTOR && typeof port.start === 'function') port.start();
}

let hostInstanceId = '';
let hostBuildDigest = '';
let hostNonce = '';
let hostEpoch = 1;
let hostReqSeq = 0;
let hostBootstrapReceived = false;
let hostRenderCommitted = false;
let hostCommittedEpoch = 0;
let hostRenderFailed = false;
let hostLastSentCommitEpoch = 0;
let lastHostBootstrap = null;
let lastHostRoute = null;
let onHostBootstrapUpdate = null;
let onHostRouteUpdate = null;
const hostPending = new Map();

function registerHostStateHandlers(onBootstrap, onRoute) {
  onHostBootstrapUpdate = onBootstrap;
  onHostRouteUpdate = onRoute;
  if (lastHostBootstrap) onBootstrap(lastHostBootstrap);
  if (
    lastHostRoute &&
    (!lastHostBootstrap ||
      !Number.isSafeInteger(lastHostBootstrap.route?.epoch) ||
      lastHostRoute.epoch > lastHostBootstrap.route.epoch)
  ) {
    onRoute(lastHostRoute);
  }
}

function notifyHostRenderCommitted(epochArg) {
  if (hostRenderFailed) return;
  hostRenderCommitted = true;
  const effectiveEpoch = Number.isSafeInteger(epochArg) && epochArg >= 1 ? epochArg : hostEpoch;
  if (effectiveEpoch > hostCommittedEpoch) hostCommittedEpoch = effectiveEpoch;
  if (
    hostPort &&
    hostNonce &&
    hostBootstrapReceived &&
    hostLastSentCommitEpoch < hostEpoch &&
    (epochArg === undefined || hostCommittedEpoch >= hostEpoch)
  ) {
    hostLastSentCommitEpoch = hostEpoch;
    postHostPortMsg(hostPort, { type: 'render-committed', nonce: hostNonce, epoch: hostEpoch });
  }
}

function notifyHostRenderFailed() {
  if (hostRenderFailed) return;
  hostRenderFailed = true;
  if (hostPort && hostNonce) {
    postHostPortMsg(hostPort, { type: 'render-failed', nonce: hostNonce, code: 'HYDRATION_FAILED' });
  }
}

function isAllowedConnectOrigin(origin) {
  if (HOST_SET_HAS(ALLOWED_HOST_ORIGINS, origin)) return true;
  if (!ALLOW_PUBLISHED_HOST_CONNECT) return false;
  try {
    const raw = typeof document !== 'undefined' ? document.getElementById('__BACI_STOREFRONT_STATE__')?.textContent : '';
    const slug = raw ? JSON.parse(raw)?.merchantSlug : '';
    return typeof slug === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug) && origin === \`https://\${slug}.usebaci.com\`;
  } catch {
    return false;
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  const safeRemoveWinListener = bindFn(window.removeEventListener);
  const onHostConnect = (event) => {
    const evSource = readMsgField(event, GET_MSG_SOURCE, 'source');
    const evOrigin = readMsgField(event, GET_MSG_ORIGIN, 'origin');
    const evData = readMsgField(event, GET_MSG_DATA, 'data');
    const candidatePort = readMsgField(event, GET_MSG_PORTS, 'ports')?.[0];
    if (
      !window.parent ||
      evSource !== window.parent ||
      !isAllowedConnectOrigin(evOrigin) ||
      hostPort ||
      evData?.type !== 'baci-experience-connect' ||
      !candidatePort ||
      typeof evData.nonce !== 'string' ||
      typeof evData.instanceId !== 'string' ||
      typeof evData.buildDigest !== 'string'
    ) {
      return;
    }
    hostPort = candidatePort;
    if (!HAS_MESSAGE_PORT_CTOR && typeof candidatePort.postMessage === 'function') {
      hostPortFallbackPost = Function.prototype.call.bind(candidatePort.postMessage, candidatePort);
    }
    hostInstanceId = evData.instanceId;
    hostBuildDigest = evData.buildDigest;
    hostNonce = evData.nonce;
    attachHostPortHandler(hostPort, (e) => {
      const m = readMsgField(e, GET_MSG_DATA, 'data');
      if (m?.type === 'bootstrap' && Number.isSafeInteger(m.bootstrap?.route?.epoch) && m.bootstrap.route.epoch >= hostEpoch) {
        hostEpoch = m.bootstrap.route.epoch;
        hostBootstrapReceived = true;
        lastHostBootstrap = m.bootstrap;
        lastHostRoute = m.bootstrap.route;
        const rerenderInFlight = typeof onHostBootstrapUpdate === 'function' && onHostBootstrapUpdate(m.bootstrap) === true;
        if (!rerenderInFlight && hostRenderCommitted && !hostRenderFailed && hostLastSentCommitEpoch < hostEpoch) {
          hostCommittedEpoch = hostEpoch;
          hostLastSentCommitEpoch = hostEpoch;
          postHostPortMsg(hostPort, { type: 'render-committed', nonce: hostNonce, epoch: hostEpoch });
        }
      } else if (m?.type === 'route' && Number.isSafeInteger(m.route?.epoch) && m.route.epoch >= hostEpoch) {
        hostEpoch = m.route.epoch;
        lastHostRoute = m.route;
        if (typeof onHostRouteUpdate === 'function') onHostRouteUpdate(m.route);
        postHostPortMsg(hostPort, { type: 'route-ack', epoch: hostEpoch });
      } else if (m?.type === 'result' && typeof m.requestId === 'string') {
        const entry = HOST_MAP_GET(hostPending, m.requestId);
        if (entry) {
          if (entry.timer !== null && SAFE_CLEAR_TIMEOUT) SAFE_CLEAR_TIMEOUT(entry.timer);
          HOST_MAP_DELETE(hostPending, m.requestId);
          entry.resolve(m.result);
        }
      }
    });
    postHostPortMsg(hostPort, { type: 'ready', nonce: hostNonce, readiness: 'react-commit/v1' });
    if (hostRenderFailed) {
      postHostPortMsg(hostPort, { type: 'render-failed', nonce: hostNonce, code: 'HYDRATION_FAILED' });
    }
    if (safeRemoveWinListener) safeRemoveWinListener(window, 'message', onHostConnect);
  };
  window.addEventListener('message', onHostConnect);
  window.addEventListener('pagehide', (ev) => {
    if (!ev?.persisted && !hostRenderCommitted) notifyHostRenderFailed();
  }, true);
}

function isValidHostRouteState(v) {
  return (
    v !== null &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Number.isSafeInteger(v.epoch) &&
    v.epoch >= 1 &&
    typeof v.routeId === 'string' &&
    v.params !== null &&
    typeof v.params === 'object' &&
    !Array.isArray(v.params) &&
    typeof v.canonicalPath === 'string' &&
    typeof v.publicDataRevision === 'string'
  );
}

const FRAMED_METHOD_CAPABILITY = Object.assign(Object.create(null), {
  'catalog.collection': 'catalog.read',
  'catalog.product': 'catalog.read',
  'catalog.variants': 'catalog.read',
  'cart.readPublic': 'cart.read-public',
  'cart.reconcile': 'cart.mutate',
  'cart.add': 'cart.mutate',
  'cart.remove': 'cart.mutate',
  'cart.set_quantity': 'cart.mutate',
  'checkout.prepare': 'checkout.prepare',
  'checkout.open': 'checkout.open',
  'navigation.go': 'navigation',
  'navigation.open': 'navigation',
});
const CART_MUTATION_METHODS = new Set(['cart.add', 'cart.remove', 'cart.set_quantity', 'cart.reconcile']);

function sendFramedBridgeRequest(method, args, fallbackEpoch, timeoutMs = 10000) {
  const capability = typeof method === 'string' ? FRAMED_METHOD_CAPABILITY[method] : undefined;
  if (!capability) {
    return Promise.resolve({ status: 'error', code: 'INVALID_REQUEST', message: 'Unsupported bridge method' });
  }
  if (!hostPort) {
    return Promise.resolve({ status: 'error', code: 'LAUNCH_EXPIRED', message: 'Framed host channel is not connected' });
  }
  if (HOST_MAP_SIZE(hostPending) >= 128) {
    return Promise.resolve({ status: 'error', code: 'QUOTA_EXCEEDED', message: 'Too many pending requests' });
  }
  const requestId = SAFE_RANDOM_UUID ? SAFE_RANDOM_UUID(crypto) : \`req_\${Date.now()}_\${++hostReqSeq}\`;
  const operationId = method === 'cart.reconcile' ? String(args?.operationId ?? '') : requestId;
  return new Promise((resolve) => {
    const timer = SAFE_SET_TIMEOUT
      ? SAFE_SET_TIMEOUT(() => {
          HOST_MAP_DELETE(hostPending, requestId);
          if (HOST_SET_HAS(CART_MUTATION_METHODS, method)) {
            resolve({ status: 'indeterminate', operationId });
            return;
          }
          resolve({ status: 'error', code: 'INVALID_REQUEST', message: 'Host bridge request timed out' });
        }, timeoutMs)
      : null;
    HOST_MAP_SET(hostPending, requestId, { resolve, timer, requestId });
    postHostPortMsg(hostPort, {
      protocol: 'baci-commerce/1',
      instanceId: hostInstanceId,
      buildDigest: hostBuildDigest,
      routeEpoch: hostEpoch || fallbackEpoch,
      requestId,
      capability,
      method,
      args,
    });
  });
}
${buildFramedBridgeDispatchersSnippet()}
`;
}

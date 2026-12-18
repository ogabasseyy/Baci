import { timingSafeEqual } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isCanonicalPilotOriginKey } from '@baci/shared/experience/canonical-origin-key';
import { hasPrivatePreviewFetchContext } from '@baci/shared/experience/private-preview-fetch-context';
import type { createBuilderPilotMcpHttpHandler } from '../../builder-mcp-server/pilot-http';
import {
  BUILDER_MCP_PATH,
  BUILDER_METADATA_PATH,
  BUILDER_PILOT_ISSUER,
  BUILDER_PILOT_MCP_HOST,
} from '../../src/lib/builder-connector/resource';
import type { createProductionExperiencePilot } from '../../src/lib/experience/production-pilot';
import { acceptBuilderPilotIngress } from '../builder-auth/pilot-ingress';
import type { createBuilderAuthRuntime } from '../builder-auth/runtime';

type NodeHandler = (
  request: IncomingMessage,
  response: ServerResponse
) => void | Promise<void>;
type PilotListeners = {
  originKey: string;
  authRuntime: Pick<
    Awaited<ReturnType<typeof createBuilderAuthRuntime>>,
    'handler'
  >;
  mcp: ReturnType<typeof createBuilderPilotMcpHttpHandler>;
  pilot: Pick<
    ReturnType<typeof createProductionExperiencePilot>,
    'deliver' | 'executionOrigin'
  >;
  nextHandler: NodeHandler;
};
type ListenerPorts = { auth: number; web: number; output: number };

const loopback = '127.0.0.1';
const brokerHost = new URL(BUILDER_PILOT_ISSUER).host;
const brokerRoutes = new Set([
  '/.well-known/openid-configuration',
  '/.well-known/oauth-authorization-server',
  '/auth',
  '/token',
  '/jwks',
  '/token/revocation',
  '/session/end',
  '/upstream/callback',
]);
const previewRoutes = new Set([
  '/builder/experience/preview',
  '/login',
  '/favicon.ico',
  '/baci-logo.svg',
  '/baci-logo-dark.svg',
]);

function requestPath(request: IncomingMessage) {
  const path = request.url?.split('?', 1)[0] ?? '';
  if (
    !path.startsWith('/') ||
    path.includes('//') ||
    path.includes('\\') ||
    path.includes('%') ||
    path.includes('#') ||
    path.split('/').some((segment) => segment === '.' || segment === '..')
  )
    return '';
  return path;
}

function allowsNext(path: string, method: string | undefined) {
  if (path === '/api/builder-experience/preview')
    return method === 'GET' || method === 'POST';
  if (path === '/auth/callback' || path === '/api/csrf')
    return method === 'GET';
  return (
    (method === 'GET' || method === 'HEAD') &&
    (previewRoutes.has(path) ||
      /^\/_next\/static\/[A-Za-z0-9._/-]+$/.test(path))
  );
}

function deny(response: ServerResponse, status = 404) {
  response.writeHead(status, { 'Cache-Control': 'no-store' });
  response.end();
}

function bind(server: Server, port: number) {
  return new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    server.once('error', onError);
    server.listen(port, loopback, () => {
      server.off('error', onError);
      resolve();
    });
  });
}

function closeServer(server: Server) {
  return new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (
        error &&
        !('code' in error && error.code === 'ERR_SERVER_NOT_RUNNING')
      )
        reject(error);
      else resolve();
    });
    server.closeAllConnections();
  });
}

export async function listenPilot(
  deps: PilotListeners,
  ports: ListenerPorts = { auth: 18791, web: 18790, output: 18792 }
) {
  if (!isCanonicalPilotOriginKey(deps.originKey))
    throw Error('INVALID_ORIGIN_KEY');
  const expectedKey = Buffer.from(deps.originKey);
  const executionOrigin = new URL(deps.pilot.executionOrigin);
  let ready = false;
  function serve(handler: NodeHandler, requestTimeout = 30000) {
    return createServer(
      { requestTimeout, headersTimeout: 10000 },
      (request, response) => {
        if (!ready) {
          deny(response, 503);
          return;
        }
        void Promise.resolve()
          .then(() => handler(request, response))
          .catch(() => {
            if (response.headersSent) response.destroy();
            else deny(response, 500);
          });
      }
    );
  }

  const auth = serve((request, response) => {
    const path = requestPath(request);
    const receipt =
      request.method === 'POST' && request.url === '/onboarding/receipt';
    const cancel = request.method === 'GET' && path === '/onboarding/cancel';
    const resume =
      request.method === 'GET' && /^\/auth\/[A-Za-z0-9_-]{43}$/.test(path);
    if (
      !receipt &&
      !cancel &&
      !resume &&
      !brokerRoutes.has(path) &&
      !path.startsWith('/interaction/')
    ) {
      deny(response);
      return;
    }
    if (!acceptBuilderPilotIngress(request, brokerHost)) {
      deny(response);
      return;
    }
    return deps.authRuntime.handler(request, response);
  });

  const web = serve((request, response) => {
    const path = requestPath(request);
    const clientIp = request.headers['x-baci-pilot-client-ip'];
    delete request.headers['x-baci-pilot-client-ip'];
    if (!acceptBuilderPilotIngress(request, BUILDER_PILOT_MCP_HOST)) {
      deny(response);
      return;
    }
    if (path === BUILDER_MCP_PATH || path === BUILDER_METADATA_PATH) {
      // Only the dedicated loopback proxy sets this trusted input from its socket peer.
      if (typeof clientIp === 'string' && isIP(clientIp))
        request.headers['x-forwarded-for'] = clientIp;
      return deps.mcp.handle(request, response);
    }
    if (path === '/api/builder/mobile-draft') {
      if (request.method !== 'POST' || request.url !== path)
        return deny(response);
      if (!/^Bearer [^\s,]+$/i.test(request.headers.authorization ?? ''))
        return deny(response, 401);
      if (request.headers['content-type']?.split(';')[0] !== 'application/json')
        return deny(response, 415);
      delete request.headers.cookie;
      request.headers['x-baci-mobile-pilot'] = '1';
    } else if (!allowsNext(path, request.method)) {
      deny(response);
      return;
    }
    for (const header of Object.keys(request.headers)) {
      if (header.startsWith('x-middleware-') || header.startsWith('x-nextjs-'))
        delete request.headers[header];
    }
    return deps.nextHandler(request, response);
  }, 310000);

  const output = serve(async (request, response) => {
    const key = request.headers['x-baci-execution-origin-key'];
    delete request.headers['x-baci-execution-origin-key'];
    if (
      typeof key !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(key) ||
      !timingSafeEqual(Buffer.from(key), expectedKey)
    ) {
      deny(response);
      return;
    }
    const path = requestPath(request);
    const resource =
      /^\/resource\/[a-f0-9]{64}\/(index\.html|app\.(?:js|css)|assets\/[a-z0-9-]{1,80})$/.exec(
        path
      )?.[1];
    if (
      request.socket.remoteAddress !== loopback ||
      request.headers.host !== executionOrigin.host ||
      request.url !== path ||
      request.headers.authorization !== undefined ||
      request.headers.cookie !== undefined ||
      (request.method !== 'GET' && request.method !== 'HEAD') ||
      !resource ||
      // Caddy accepts GET only; loopback HEAD diagnostics use the same
      // browser-context predicate before ticket delivery.
      !hasPrivatePreviewFetchContext(resource, (name) => request.headers[name])
    ) {
      deny(response);
      return;
    }
    const origin = request.headers.origin;
    const file = await deps.pilot.deliver(
      new Request(new URL(path, executionOrigin), {
        headers: origin ? { origin } : undefined,
      })
    );
    const headers = Object.fromEntries(file.headers);
    delete headers['set-cookie'];
    response.writeHead(file.status, headers);
    if (request.method === 'HEAD' || !file.body) {
      await file.body?.cancel();
      response.end();
    } else {
      await pipeline(
        Readable.fromWeb(file.body as import('node:stream/web').ReadableStream),
        response
      );
    }
  });

  let closing: Promise<void> | undefined;
  function close() {
    ready = false;
    closing ??= (async () => {
      const results = await Promise.allSettled([
        deps.mcp.close(),
        closeServer(auth),
        closeServer(web),
        closeServer(output),
      ]);
      const failed = results.find((result) => result.status === 'rejected');
      if (failed) throw failed.reason;
    })();
    return closing;
  }

  try {
    await bind(auth, ports.auth);
    await bind(web, ports.web);
    await bind(output, ports.output);
    ready = true;
    return close;
  } catch (error) {
    await close().catch(() => undefined);
    throw error;
  }
}

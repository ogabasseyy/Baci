import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { fileURLToPath } from 'node:url';
import next from 'next';
import { BUILDER_PILOT_MCP_HOST as pilotHost } from '../../src/lib/builder-connector/resource';

const webDirectory = fileURLToPath(new URL('../../', import.meta.url));

/** Opens the dedicated Next build inside the pilot's existing loopback process. */
export async function openPilotNext() {
  if (
    process.env.NODE_ENV !== 'production' ||
    process.env.BUILDER_PRIVATE_PILOT !== '1' ||
    process.env.NEXT_PUBLIC_ROOT_DOMAIN !== pilotHost
  ) {
    throw Error('INVALID_BUILDER_PILOT_NEXT_CONFIG');
  }

  // These options set Next's absolute request URL. The parent owns the socket.
  const app = next({
    dev: false,
    dir: webDirectory,
    hostname: pilotHost,
    // Next registers an upgrade handler on this server. The pilot never listens
    // on it, so upgrades cannot bypass the existing loopback allowlist.
    httpServer: createServer(),
    port: 443,
    quiet: true,
  });
  try {
    await app.prepare();
  } catch (error) {
    await app.close();
    throw error;
  }

  const handle = app.getRequestHandler();
  return {
    async nextHandler(request: IncomingMessage, response: ServerResponse) {
      if (request.headers.host !== pilotHost) {
        response.writeHead(421, { 'Cache-Control': 'private, no-store' });
        response.end();
        return;
      }

      request.headers['x-forwarded-host'] = pilotHost;
      request.headers['x-forwarded-proto'] = 'https';
      request.headers['x-forwarded-port'] = '443';
      await handle(request, response);
    },
    close: () => app.close(),
  };
}

import { createServer } from 'node:http';
import { createRemoteJWKSet } from 'jose';
import { createBuilderBackendClient } from './backend-client';
import { createBuilderMcpHttpHandler } from './http';
import { BUILDER_ISSUER } from './metadata';
import type { BuilderMcpDependencies } from './registry';
import { createBuilderTransportVerifier } from './token-verifier';
/** Public JWKS + outer-token HTTPS forwarder only. No vault, database, cookies or admin client. */
export function createBuilderMcpNodeServer(
  options: { experience?: BuilderMcpDependencies['experience'] | false } = {}
) {
  // Milestone 1 enables experience tools on the stateless MCP forwarder by default;
  // backend execution remains gated by BUILDER_ACCOUNT_LINKING_ENABLED + BUILDER_PRIVATE_STORAGE_ENABLED.
  const defaultExperience =
    process.env.BUILDER_MCP_EXPERIENCE_ENABLED === 'false'
      ? undefined
      : ({ enabled: true } as const);
  const experience =
    options.experience === false
      ? undefined
      : (options.experience ?? defaultExperience);
  const handler = createBuilderMcpHttpHandler({
    // The listener is loopback-only; the local proxy overwrites X-Forwarded-For.
    trustedProxies: ['127.0.0.1', '::1'],
    verifyAccessToken: createBuilderTransportVerifier(
      createRemoteJWKSet(new URL(`${BUILDER_ISSUER}/jwks`))
    ),
    executeBuilderTool: createBuilderBackendClient(),
    ...(experience ? { experience } : {}),
  });
  const server = createServer((req, res) => {
    void handler.handle(req, res).catch(() => {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: 'Read the operation status before retrying.',
          })
        );
      } else res.end();
    });
  });
  // Match backend-client's 300s finalize_experience_build budget (+10s headroom) when experience
  // tools are enabled; http.ts still enforces its 15s LARGE_BODY_READ_TIMEOUT_MS on request bodies.
  server.requestTimeout = experience ? 310000 : 30000;
  server.headersTimeout = 10000;
  return {
    server,
    async close() {
      await handler.close();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => {
          if (
            error &&
            'code' in error &&
            error.code !== 'ERR_SERVER_NOT_RUNNING'
          )
            reject(error);
          else resolve();
        })
      );
    },
  };
}

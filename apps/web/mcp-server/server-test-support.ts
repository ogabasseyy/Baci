import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import { serveCatalogFixture } from './server-catalog-fixtures';

type JsonRpcResponse = { result?: unknown };

interface McpToolDefinition {
  name: string;
  description?: string;
  inputSchema: { properties: Record<string, unknown> };
}

interface StartedMcpServer {
  baseUrl: string;
  process: ChildProcessWithoutNullStreams;
}

const webRootDirectory = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRootDirectory = dirname(dirname(webRootDirectory));
const tsxExecutable = join(
  repoRootDirectory, 'node_modules/.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx'
);

async function postMcpJsonRpc(
  serverBaseUrl: string,
  request: { id: number; method: string; params: Record<string, unknown> }
): Promise<JsonRpcResponse> {
  const response = await fetch(`${serverBaseUrl}/mcp`, {
    body: JSON.stringify({ jsonrpc: '2.0', ...request }),
    headers: {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'mcp-protocol-version': '2025-06-18',
    },
    method: 'POST',
  });
  expect(response.status).toBe(200);
  return (await response.json()) as JsonRpcResponse;
}

function getResultTools(payload: JsonRpcResponse): McpToolDefinition[] {
  const result = payload.result;
  if (!result || typeof result !== 'object' || !('tools' in result)) {
    throw new Error('MCP tools/list response did not include tools');
  }
  const tools = (result as { tools?: unknown }).tools;
  if (!Array.isArray(tools)) {
    throw new Error('MCP tools/list response tools field was not an array');
  }
  return tools as McpToolDefinition[];
}

function getResultRecord(payload: JsonRpcResponse): Record<string, unknown> {
  if (!payload.result || typeof payload.result !== 'object') {
    throw new Error('MCP response did not include a result object');
  }
  return payload.result as Record<string, unknown>;
}

async function startPostgrestStub(
  merchantAvailable = true,
  productQueryFails = false,
  workerRpcFails = false
) {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    response.setHeader('content-type', 'application/json');
    // The startup capability probe (and any cart read) arrives with the
    // worker JWT, not the anon key: answer the cart-get RPC with the
    // empty set for any Bearer credential like the anchor-policies fixture
    // does, or with a gateway-style 403 when the test stages a
    // mis-issued capability.
    if (
      url.pathname.endsWith('/rest/v1/rpc/get_mcp_guest_cart') &&
      (request.headers.authorization ?? '').startsWith('Bearer ')
    ) {
      request.on('data', () => {});
      request.on('end', () => {
        if (workerRpcFails) {
          response.statusCode = 403;
          response.end(JSON.stringify({ message: 'Invalid worker JWT' }));
          return;
        }
        response.end(JSON.stringify([]));
      });
      return;
    }
    if (request.headers.authorization !== 'Bearer test-anon-key') {
      response.statusCode = 403;
      response.end(JSON.stringify({ message: 'Expected anonymous client' }));
      return;
    }
    if (url.pathname.endsWith('/rest/v1/orders') || url.pathname.endsWith('/rest/v1/chat_orders')) {
      response.statusCode = 403;
      response.end(JSON.stringify({ message: 'Private tables are unavailable' }));
      return;
    }
    if (url.pathname.endsWith('/rest/v1/merchants')) {
      response.end(JSON.stringify(merchantAvailable ? { id: 'merchant-1' } : null));
      return;
    }
    if (
      url.pathname.endsWith('/rest/v1/rpc/storefront_search_merchant_is_visible')
    ) {
      request.on('data', () => {});
      request.on('end', () => {
        response.end(JSON.stringify(Boolean(merchantAvailable)));
      });
      return;
    }
    if (productQueryFails && url.pathname.endsWith('/rest/v1/products')) {
      response.statusCode = 503;
      response.end(JSON.stringify({ code: 'PGRST000', message: 'Fixture database unavailable' }));
      return;
    }
    if (serveCatalogFixture(request, response, url)) return;
    response.statusCode = 404;
    response.end(JSON.stringify({ message: 'not found' }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('PostgREST stub did not bind a TCP port');
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

async function startMcpServerWithPostgrest(
  envOverrides: NodeJS.ProcessEnv,
  options: {
    merchantAvailable?: boolean;
    productQueryFails?: boolean;
    workerRpcFails?: boolean;
  } = {}
): Promise<StartedMcpServer & { close: () => Promise<void> }> {
  const postgrest = await startPostgrestStub(
    options.merchantAvailable,
    options.productQueryFails,
    options.workerRpcFails
  );
  let server: StartedMcpServer;
  try {
    server = await startMcpServer({
      ...envOverrides,
      NEXT_PUBLIC_SUPABASE_URL: postgrest.baseUrl,
    });
  } catch (error) {
    await postgrest.close();
    throw error;
  }
  return {
    ...server,
    close: async () => {
      try {
        await stopMcpServer(server.process);
      } finally {
        await postgrest.close();
      }
    },
  };
}

async function startMcpServer(
  envOverrides: NodeJS.ProcessEnv = {}
): Promise<StartedMcpServer> {
  const serverProcess = spawn(tsxExecutable, ['mcp-server/server.ts'], {
    cwd: webRootDirectory,
    env: buildMcpServerEnv(envOverrides),
  });
  try {
    const port = await waitForMcpServerStartup(serverProcess);
    return { baseUrl: `http://127.0.0.1:${port}`, process: serverProcess };
  } catch (error) {
    await stopMcpServer(serverProcess);
    throw error;
  }
}

function buildMcpServerEnv(overrides: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    MCP_AGENTIC_CHECKOUT_BASE_URL: 'https://ogabassey.test',
    MCP_PORT: '0',
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
    OPENAI_AGENTIC_API_KEY: 'test-agentic-key',
    OPENAI_AGENTIC_SIGNING_KEY: 'test-signing-key',
    PAYSTACK_SECRET_KEY: 'test-paystack-key',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon-key',
    // A structurally-valid worker JWT (role + far-future exp): the
    // server checks its shape at startup, never its signature.
    MCP_GUEST_CART_WORKER_TOKEN:
      'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoibWNwX2d1ZXN0X2NhcnRfd29ya2VyIiwiZXhwIjoyMDAwMDAwMDAwMH0.test-signature',
    ...overrides,
  };
  if (!Object.hasOwn(overrides, 'MCP_ENABLE_AGENTIC_CHECKOUT_TOOLS')) {
    delete env.MCP_ENABLE_AGENTIC_CHECKOUT_TOOLS;
  }
  if (!Object.hasOwn(overrides, 'MCP_ENABLE_ORDER_PAYMENT_TOOLS')) {
    delete env.MCP_ENABLE_ORDER_PAYMENT_TOOLS;
  }
  if (!Object.hasOwn(overrides, 'AGENTIC_PAYSTACK_DVA_MODE')) {
    delete env.AGENTIC_PAYSTACK_DVA_MODE;
  }
  return env;
}

async function waitForMcpServerStartup(
  child: ChildProcessWithoutNullStreams
): Promise<number> {
  let stderr = '';
  let stdout = '';
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(
        new Error(
          `Timed out waiting for MCP server startup: stdout=${stdout} stderr=${stderr}`
        )
      );
    }, 10_000);
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      const startupMatch = /\{[^\n]*"event":"startup"[^\n]*\}/.exec(stdout);
      if (!startupMatch) return;
      const startupEvent = JSON.parse(startupMatch[0]) as { port?: unknown };
      if (typeof startupEvent.port !== 'number' || startupEvent.port <= 0) {
        reject(new Error(`MCP server reported invalid startup port: ${stdout}`));
        return;
      }
      clearTimeout(timeout);
      resolve(startupEvent.port);
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timeout);
      reject(
        new Error(
          `MCP server exited before startup: code=${code ?? 'null'} signal=${signal ?? 'null'} stdout=${stdout} stderr=${stderr}`
        )
      );
    });
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
  });
}

async function stopMcpServer(
  child: ReturnType<typeof spawn> | undefined
): Promise<void> {
  if (!child || child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 5_000);
    child.once('exit', () => {
      clearTimeout(timeout);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

export const mcpServerTestSupport = {
  buildMcpServerEnv,
  getResultRecord,
  getResultTools,
  postMcpJsonRpc,
  startMcpServer,
  startMcpServerWithPostgrest,
  stopMcpServer,
} as const;

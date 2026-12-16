#!/usr/bin/env node

import { pathToFileURL } from 'node:url';
import {
  DEFAULT_REQUIRED_TOOLS,
  DEFAULT_REQUIRED_TOOL_SCHEMA_CONTRACTS,
  RETIRED_PUBLIC_TOOLS,
} from './mcp-tool-contracts.mjs';
import {
  assertLoopbackUrl,
  parseRequiredTools,
  parseTimeoutMs,
  validateToolSchemaContracts,
} from './mcp-validate-tool-schemas.mjs';

export {
  assertLoopbackUrl,
  DEFAULT_REQUIRED_TOOLS,
  DEFAULT_REQUIRED_TOOL_SCHEMA_CONTRACTS,
  parseRequiredTools,
  parseTimeoutMs,
  validateToolSchemaContracts,
};

const DEFAULT_HEALTH_URL = 'https://mcp.ogabassey.com/health';
const DEFAULT_MCP_URL = 'https://mcp.ogabassey.com/mcp';
export const SMOKE_USER_AGENT =
  'Baci-MCP-Production-Smoke/1.0 (+https://ogabassey.com)';
const FETCH_ATTEMPTS = 5;
const FETCH_RETRY_DELAY_MS = 2000;
let timeoutMs = 15000;
const healthUrl = process.env.MCP_HEALTH_URL || DEFAULT_HEALTH_URL;
const mcpUrl = process.env.MCP_SMOKE_URL || DEFAULT_MCP_URL;
const loopbackMcpUrl = (process.env.MCP_LOOPBACK_SMOKE_URL || '').trim();
const requiredTools = parseRequiredTools(
  process.env.MCP_REQUIRED_TOOLS,
  DEFAULT_REQUIRED_TOOLS
);

async function drainBody(response) {
  await response?.body?.cancel().catch(() => undefined);
}

async function main() {
  timeoutMs = parseTimeoutMs(process.env.MCP_SMOKE_TIMEOUT_MS, timeoutMs);
  const validatedLoopbackUrl = loopbackMcpUrl
    ? assertLoopbackUrl(loopbackMcpUrl)
    : '';
  await assertHealthy(healthUrl);
  const { targetUrl, tools } = await resolveLiveTools({
    loopbackMcpUrl: validatedLoopbackUrl,
    mcpUrl,
  });
  const toolNames = tools.map((tool) => tool.name).sort();
  const toolNameSet = new Set(toolNames);
  const missingTools = requiredTools.filter((tool) => !toolNameSet.has(tool));
  // An explicit inventory override can target a different MCP server, where
  // the same name may describe a real cart mutation rather than our old alias.
  const retiredTools =
    requiredTools === DEFAULT_REQUIRED_TOOLS
      ? RETIRED_PUBLIC_TOOLS.filter((tool) => toolNameSet.has(tool))
      : [];

  if (missingTools.length > 0 || retiredTools.length > 0) {
    throw new Error(
      [
        `MCP production smoke failed for ${targetUrl}.`,
        ...(missingTools.length
          ? [`Missing tools: ${missingTools.join(', ')}`]
          : []),
        ...(retiredTools.length
          ? [`Retired tools: ${retiredTools.join(', ')}`]
          : []),
        `Live tools: ${toolNames.join(', ')}`,
      ].join('\n')
    );
  }

  const schemaErrors = validateToolSchemaContracts(
    tools,
    DEFAULT_REQUIRED_TOOL_SCHEMA_CONTRACTS,
    requiredTools
  );

  if (schemaErrors.length > 0) {
    throw new Error(
      [
        `MCP production smoke failed for ${targetUrl}.`,
        'Invalid tool schemas:',
        ...schemaErrors.map((error) => `- ${error}`),
      ].join('\n')
    );
  }

  console.log(
    `MCP production smoke passed for ${targetUrl}: ${toolNames.length} tools`
  );
  console.log(`Verified tools: ${requiredTools.join(', ')}`);
  console.log(
    `Verified schema contracts: ${Object.keys(
      DEFAULT_REQUIRED_TOOL_SCHEMA_CONTRACTS
    )
      .filter((tool) => requiredTools.includes(tool))
      .join(', ')}`
  );
}

async function assertHealthy(url) {
  const response = await fetchWithTimeout(url, {
    headers: {
      accept: 'application/json',
      'user-agent': SMOKE_USER_AGENT,
    },
  });

  if (!response.ok) {
    await drainBody(response);
    throw new Error(
      `MCP health check failed for ${url}: HTTP ${response.status}`
    );
  }

  const body = await response.json();
  if (body?.status !== 'healthy') {
    throw new Error(
      `MCP health check returned non-healthy status: ${JSON.stringify(body)}`
    );
  }
}

function requestToolsList(url) {
  return fetchWithTimeout(url, {
    body: JSON.stringify({
      id: 1,
      jsonrpc: '2.0',
      method: 'tools/list',
      params: {},
    }),
    headers: {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'user-agent': SMOKE_USER_AGENT,
    },
    method: 'POST',
  });
}

async function parseToolsResponse(url, response) {
  const body = await response.json();
  if (body.error) {
    throw new Error(
      `MCP tools/list returned error for ${url}: ${JSON.stringify(body.error)}`
    );
  }

  const tools = body?.result?.tools;
  if (!Array.isArray(tools)) {
    throw new Error(
      `MCP tools/list returned an invalid body for ${url}: ${JSON.stringify(body)}`
    );
  }

  return tools.filter(
    (tool) => tool && typeof tool === 'object' && typeof tool.name === 'string'
  );
}

async function resolveLiveTools({
  loopbackMcpUrl: fallbackUrl,
  mcpUrl: primaryUrl,
}) {
  const response = await requestToolsList(primaryUrl);
  if (response.ok) {
    return {
      targetUrl: primaryUrl,
      tools: await parseToolsResponse(primaryUrl, response),
    };
  }

  await drainBody(response);

  if (response.status === 403 && fallbackUrl && fallbackUrl !== primaryUrl) {
    console.log(
      `External MCP client gate ${primaryUrl} enforced HTTP 403 (mTLS required); verifying live inventory via origin loopback ${fallbackUrl}`
    );
    const loopbackResponse = await requestToolsList(fallbackUrl);
    if (!loopbackResponse.ok) {
      await drainBody(loopbackResponse);
      throw new Error(
        `MCP loopback tools/list failed for ${fallbackUrl}: HTTP ${loopbackResponse.status}`
      );
    }
    return {
      targetUrl: fallbackUrl,
      tools: await parseToolsResponse(fallbackUrl, loopbackResponse),
    };
  }

  const hint =
    response.status === 403
      ? ' (origin nginx mTLS client gate rejected unauthenticated request; set MCP_LOOPBACK_SMOKE_URL on the origin host runner)'
      : '';
  throw new Error(
    `MCP tools/list failed for ${primaryUrl}: HTTP ${response.status}${hint}`
  );
}

function formatErrorCause(cause) {
  if (cause instanceof Error) {
    return cause.message;
  }

  try {
    return JSON.stringify(cause) ?? String(cause);
  } catch {
    return String(cause);
  }
}

async function fetchWithTimeout(url, init) {
  let lastError;

  for (let attempt = 1; attempt <= FETCH_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (response.ok || response.status < 500 || attempt === FETCH_ATTEMPTS) {
        return response;
      }

      await drainBody(response);
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      console.warn(
        `[Attempt ${attempt}/${FETCH_ATTEMPTS}] Failed to fetch ${url}: ${
          error instanceof Error ? error.message : error
        }`,
        error && typeof error === 'object' && 'cause' in error && error.cause
          ? `(Cause: ${formatErrorCause(error.cause)})`
          : ''
      );
      if (attempt === FETCH_ATTEMPTS) {
        throw error;
      }
      lastError = error;
    }

    await sleep(FETCH_RETRY_DELAY_MS * attempt);
  }

  throw lastError;
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

import { PLATFORM_CONFIG } from '@/config/platform';
import { PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION } from '@/lib/agentic/public-mcp-http';

export const DEVELOPERS_CANONICAL_BASE = PLATFORM_CONFIG.url.replace(
  /\/+$/,
  ''
);
export const DEVELOPERS_PAGE_URL = `${DEVELOPERS_CANONICAL_BASE}/developers`;

export const DEVELOPERS_PAGE_TITLE =
  'Baci Developers — API, MCP & Agent Integration Docs';
export const DEVELOPERS_PAGE_DESCRIPTION =
  'Public developer documentation for the Baci commerce API, OpenAPI schema, Model Context Protocol (MCP) storefront endpoints, rate limits, and deprecation policy.';

export const DISCOVERY_ENDPOINTS = [
  {
    name: 'OpenAPI 3.1 Specification',
    path: 'https://<storefront-domain>/openapi.json',
    description:
      'Storefront-scoped REST schema for catalog search, lookup, checkout sessions, and typed error models on enabled agentic commerce storefronts.',
  },
  {
    name: 'MCP Discovery Manifest',
    path: 'https://<storefront-domain>/.well-known/mcp.json',
    description:
      'Model Context Protocol server card exposing public read-only Streamable HTTP storefront tools at /api/mcp.',
  },
  {
    name: 'Agent Skills Index',
    path: '/.well-known/agent-skills/index.json',
    description:
      'Skill index with SHA-256 digests and when-to-use guidance for AI shopping and browsing agents.',
  },
  {
    name: 'LLM Context & Markdown Negotiation',
    path: '/llms.txt',
    description:
      'Domain-scoped guide for AI agents (served on both usebaci.com and published storefronts). Public pages also support Accept: text/markdown with Vary: Accept.',
  },
  {
    name: 'Agent Commerce & UCP Profiles',
    path: 'https://<storefront-domain>/.well-known/ucp',
    description:
      'Universal Commerce Protocol and ACP capability manifests scoped per published storefront host.',
  },
] as const;

export const RATE_LIMIT_HEADERS = [
  {
    header: 'RateLimit-Limit',
    meaning:
      'Maximum requests permitted within the route quota window (enforced on /api/* routes; advisory cadence on static discovery documents).',
  },
  {
    header: 'RateLimit-Policy',
    meaning:
      'Structured IETF quota policy (for example, 50;w=60 for 50 requests per 60 seconds; enforced on /api/* routes and advisory on discovery manifests).',
  },
  {
    header: 'RateLimit-Remaining',
    meaning: 'Remaining quota in the active window (included on HTTP 429).',
  },
  {
    header: 'RateLimit-Reset & Retry-After',
    meaning:
      'Seconds until the current quota window resets; honor Retry-After before retrying a 429 response.',
  },
] as const;

export const MCP_INITIALIZE_CURL_EXAMPLE = `curl -sS -X POST https://<storefront-domain>/api/mcp \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"${PUBLIC_STOREFRONT_MCP_PROTOCOL_VERSION}","capabilities":{},"clientInfo":{"name":"my-agent","version":"1.0"}}}'`;

export const REST_DISCOVERY_CURL_EXAMPLE = `# Fetch Markdown directly via content negotiation
curl -sS -H "Accept: text/markdown" https://<storefront-domain>/

# Inspect public catalog products with standard rate-limit headers
curl -sS -i "https://<storefront-domain>/api/storefront/products?limit=10"`;

export const DEVELOPERS_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'TechArticle',
  headline: DEVELOPERS_PAGE_TITLE,
  description: DEVELOPERS_PAGE_DESCRIPTION,
  url: DEVELOPERS_PAGE_URL,
  publisher: {
    '@type': 'Organization',
    name: PLATFORM_CONFIG.name,
    url: DEVELOPERS_CANONICAL_BASE,
  },
  isPartOf: {
    '@type': 'WebSite',
    name: PLATFORM_CONFIG.name,
    url: DEVELOPERS_CANONICAL_BASE,
  },
} as const;

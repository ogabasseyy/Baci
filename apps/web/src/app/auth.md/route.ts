import { AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS } from '@/config/agentic-payment-discovery-cache';
import {
  AGENTIC_DEPRECATION_MINIMUM_NOTICE_DAYS,
  AGENTIC_DEPRECATION_POLICY_URL,
} from '@/lib/agentic/agentic-response-headers';
import { AGENTIC_API_VERSION } from '@/lib/agentic/api-versions';
import {
  resolveStorefrontAgentDisplayName,
  resolveStorefrontAgentMerchant,
} from '@/lib/agentic/resolve-storefront-agent-merchant';
import { buildStorefrontAgentDiscoveryGateResponse } from '@/lib/agentic/storefront-agent-discovery-response';
import { buildRouteRateLimitHeaders } from '@/lib/rate-limit-headers';
import { buildRequestBaseUrl } from '@/lib/storefront-host';

function buildAuthMarkdown(
  baseUrl: string,
  storeName: string,
  options: { includeMcpDiscovery: boolean; includePublicMcp: boolean }
): string {
  const ogabasseyDiscoveryLines = options.includeMcpDiscovery
    ? `- OpenAPI description: ${baseUrl}/openapi.json\n- MCP server card: ${baseUrl}/.well-known/mcp/server-card.json\n`
    : '';
  const publicMcpLines = options.includePublicMcp
    ? `- MCP discovery manifest (Streamable HTTP, read-only): ${baseUrl}/.well-known/mcp.json\n- Public read-only MCP endpoint: ${baseUrl}/api/mcp\n`
    : '';
  return `# auth.md

${storeName} publishes agent authentication and discovery metadata for the
current storefront host at ${baseUrl}.

${storeName} exposes public catalog and storefront discovery surfaces for agents.

## Step 1 - Discover

- Agent commerce manifest: ${baseUrl}/agent-commerce.json
- UCP profile: ${baseUrl}/.well-known/ucp
- ACP profile: ${baseUrl}/.well-known/acp.json
${ogabasseyDiscoveryLines}${publicMcpLines}- OAuth Protected Resource Metadata: ${baseUrl}/.well-known/oauth-protected-resource
- OAuth Authorization Server Metadata: ${baseUrl}/.well-known/oauth-authorization-server

## Step 2 - Authenticate

Browser and account APIs use the OAuth/OIDC authorization server advertised in
the protected-resource metadata. Agentic catalog, checkout, and order routes
use the bearer_hmac contract described in agent-commerce.json.

## agent_auth

The OAuth Authorization Server Metadata includes an \`agent_auth\` block for
agent registration discovery:

- skill: ${baseUrl}/auth.md
- identity_endpoint: ${baseUrl}/.well-known/agent-auth
- claim_endpoint: ${baseUrl}/.well-known/agent-auth/claim
- register_uri: ${baseUrl}/.well-known/agent-auth
- claim_uri: ${baseUrl}/.well-known/agent-auth/claim
- revocation_uri: ${baseUrl}/.well-known/agent-auth/revoke
- identity_types_supported: identity_assertion
- assertion_types_supported: urn:ietf:params:oauth:token-type:id-jag
- credential_types_supported: api_key
- credential_format: bearer_hmac

${storeName} currently issues agent checkout credentials only to approved
integrations after review. Unknown agents should not expect automatic OAuth
client registration or public credential issuance.

## Step 3 - Use Agentic Credentials

Approved agentic clients present \`Authorization: Bearer <credential>\` plus the
request integrity headers documented in agent-commerce.json. All mutating
actions also require explicit user intent and idempotency keys;
read-only catalog queries remain signed but do not require an idempotency key.

## Versioning, Deprecation & Rate Limits

- Current \`Api-Version\`: \`${AGENTIC_API_VERSION}\` (sent in requests and echoed in responses).
- Breaking contract changes ship under a new \`YYYY-MM-DD\` version with at least ${AGENTIC_DEPRECATION_MINIMUM_NOTICE_DAYS} days advance notice using RFC 8594 \`Deprecation\`, \`Sunset\`, and \`Link\` (\`rel="sunset"\`) headers.
- Policy reference: ${AGENTIC_DEPRECATION_POLICY_URL}
- API and discovery endpoints emit IETF \`RateLimit-Limit\` and \`RateLimit-Policy\` headers (plus \`Retry-After\` on \`429 Too Many Requests\`).

## Errors

Treat 401 responses as expired or invalid credentials, 403 responses as denied
scope or merchant policy, 409 responses as recoverable checkout or account-state
conflicts that require user resolution or retry, and 428 responses as missing
user confirmation.
Agents should not invent OAuth clients or request merchant/customer account
access through browser sessions.
`;
}

export async function GET(request: Request): Promise<Response> {
  const resolved = await resolveStorefrontAgentMerchant(request);
  const { merchant, hostname, isOgabasseyHost } = resolved;
  const blocked = buildStorefrontAgentDiscoveryGateResponse(resolved, {
    contentType: 'text/markdown',
  });
  if (blocked) {
    return blocked;
  }
  const storeName = resolveStorefrontAgentDisplayName({
    merchant,
    hostname,
    fallback: 'This storefront',
  });

  return new Response(
    buildAuthMarkdown(buildRequestBaseUrl(request), storeName, {
      includeMcpDiscovery: isOgabasseyHost,
      includePublicMcp: Boolean(merchant),
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        ...AGENTIC_PAYMENT_DISCOVERY_NO_STORE_HEADERS,
        ...buildRouteRateLimitHeaders('/auth.md'),
        Vary: 'Accept',
        'X-Robots-Tag': 'noarchive',
      },
    }
  );
}

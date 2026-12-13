import { buildAgentAuthIssuer } from './agent-auth-issuer';
import { buildAgentAuthMetadata } from './agent-auth-metadata';
import { normalizeBaseUrl } from './normalize-base-url';

const AGENT_AUTH_SCOPES = [
  'agent:catalog:read',
  'agent:checkout:write',
] as const;

function resolveDefaultResourceName(normalizedBaseUrl: string): string {
  const hostname = new URL(normalizedBaseUrl).hostname
    .toLowerCase()
    .replace(/^www\./, '');
  const storeLabel = hostname === 'ogabassey.com' ? 'Ogabassey' : 'Storefront';
  return `${storeLabel} Agentic Commerce API`;
}

export function buildOAuthProtectedResourceMetadata({
  baseUrl,
  storeName,
}: {
  baseUrl: string;
  storeName?: string;
}) {
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);
  const trimmedStoreName = storeName?.trim();

  return {
    resource: `${normalizedBaseUrl}/api`,
    resource_name: trimmedStoreName
      ? `${trimmedStoreName} Agentic Commerce API`
      : resolveDefaultResourceName(normalizedBaseUrl),
    resource_documentation: `${normalizedBaseUrl}/auth.md`,
    authorization_servers: [buildAgentAuthIssuer(normalizedBaseUrl)],
    scopes_supported: [...AGENT_AUTH_SCOPES],
    bearer_methods_supported: ['header'],
    agent_auth: buildAgentAuthMetadata(normalizedBaseUrl),
  };
}

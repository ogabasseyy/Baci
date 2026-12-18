import { describe, expect, it } from 'vitest';
import { buildOAuthProtectedResourceMetadata } from './oauth-protected-resource-metadata';

describe('buildOAuthProtectedResourceMetadata', () => {
  it('builds protected resource metadata for the current resource host', () => {
    const metadata = buildOAuthProtectedResourceMetadata({
      baseUrl: 'https://merchant.example',
    });

    expect(metadata).toEqual({
      resource: 'https://merchant.example/api',
      resource_name: 'Storefront Agentic Commerce API',
      resource_documentation: 'https://merchant.example/auth.md',
      authorization_servers: ['https://merchant.example/agent-auth/v1'],
      scopes_supported: ['agent:catalog:read', 'agent:checkout:write'],
      bearer_methods_supported: ['header'],
      agent_auth: {
        skill: 'https://merchant.example/auth.md',
        identity_endpoint: 'https://merchant.example/.well-known/agent-auth',
        claim_endpoint: 'https://merchant.example/.well-known/agent-auth/claim',
        register_uri: 'https://merchant.example/.well-known/agent-auth',
        claim_uri: 'https://merchant.example/.well-known/agent-auth/claim',
        revocation_uri:
          'https://merchant.example/.well-known/agent-auth/revoke',
        identity_types_supported: ['identity_assertion'],
        identity_assertion: {
          assertion_types_supported: [
            'urn:ietf:params:oauth:token-type:id-jag',
          ],
          credential_types_supported: ['api_key'],
          credential_format: 'bearer_hmac',
          registration_policy: 'manual_approval',
        },
        events_supported: [
          'https://schemas.workos.com/events/agent/auth/identity/assertion/revoked',
        ],
        service_documentation: 'https://merchant.example/auth.md',
      },
    });
  });

  it('normalizes whitespace and trailing slashes in metadata inputs', () => {
    expect(
      buildOAuthProtectedResourceMetadata({
        baseUrl: ' https://merchant.example/// ',
      })
    ).toMatchObject({
      resource: 'https://merchant.example/api',
      resource_documentation: 'https://merchant.example/auth.md',
      authorization_servers: ['https://merchant.example/agent-auth/v1'],
      agent_auth: {
        register_uri: 'https://merchant.example/.well-known/agent-auth',
      },
    });
  });

  it('uses explicit storeName or Ogabassey host branding when applicable', () => {
    expect(
      buildOAuthProtectedResourceMetadata({
        baseUrl: 'https://ogabassey.com',
      }).resource_name
    ).toBe('Ogabassey Agentic Commerce API');

    expect(
      buildOAuthProtectedResourceMetadata({
        baseUrl: 'https://acme.example',
        storeName: 'Acme Store',
      }).resource_name
    ).toBe('Acme Store Agentic Commerce API');
  });

  it('rejects malformed discovery URLs', () => {
    expect(() =>
      buildOAuthProtectedResourceMetadata({
        baseUrl: 'not-a-url',
      })
    ).toThrow(TypeError);
  });
});

import { expect, it } from 'vitest';
import { resolveBuilderHttpProfile } from './http-profile';

it('keeps public MCP discovery and allowed origins on the public profile', () => {
  expect(resolveBuilderHttpProfile()).toEqual({
    host: 'mcp.usebaci.com',
    resource: 'https://mcp.usebaci.com/builder/mcp',
    metadataUrl:
      'https://mcp.usebaci.com/.well-known/oauth-protected-resource/builder/mcp',
    protectedResource: {
      resource: 'https://mcp.usebaci.com/builder/mcp',
      authorization_servers: ['https://auth.usebaci.com'],
      scopes_supported: [
        'storefront.read',
        'storefront.write',
        'storefront.publish',
      ],
      bearer_methods_supported: ['header'],
    },
    allowedOrigins: new Set([
      'https://chatgpt.com',
      'https://usebaci.com',
      'https://mcp.usebaci.com',
    ]),
  });
});

it('isolates pilot discovery, write scopes and same-site origin from the public profile', () => {
  expect(resolveBuilderHttpProfile(true)).toEqual({
    host: 'builder-mcp.usebaci.com',
    resource: 'https://builder-mcp.usebaci.com/builder/mcp',
    metadataUrl:
      'https://builder-mcp.usebaci.com/.well-known/oauth-protected-resource/builder/mcp',
    protectedResource: {
      resource: 'https://builder-mcp.usebaci.com/builder/mcp',
      authorization_servers: ['https://builder-auth.usebaci.com'],
      scopes_supported: ['storefront.read', 'storefront.write'],
      bearer_methods_supported: ['header'],
    },
    allowedOrigins: new Set([
      'https://chatgpt.com',
      'https://builder-mcp.usebaci.com',
    ]),
  });
});

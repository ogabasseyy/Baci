import {
  BUILDER_MCP_HOST,
  BUILDER_METADATA_URL,
  BUILDER_PILOT_ISSUER,
  BUILDER_PILOT_MCP_HOST,
  BUILDER_PILOT_METADATA_URL,
  BUILDER_PILOT_RESOURCE,
} from '../src/lib/builder-connector/resource';
import { BUILDER_RESOURCE, builderProtectedResource } from './metadata';

export function resolveBuilderHttpProfile(pilot?: true) {
  const host = pilot ? BUILDER_PILOT_MCP_HOST : BUILDER_MCP_HOST;
  const resource = pilot ? BUILDER_PILOT_RESOURCE : BUILDER_RESOURCE;
  const protectedResource = pilot
    ? {
        ...builderProtectedResource,
        resource: BUILDER_PILOT_RESOURCE,
        authorization_servers: [BUILDER_PILOT_ISSUER],
        scopes_supported: ['storefront.read', 'storefront.write'],
      }
    : builderProtectedResource;
  const allowedOrigins = new Set([
    'https://chatgpt.com',
    ...(pilot ? [] : ['https://usebaci.com']),
    `https://${host}`,
  ]);
  return {
    host,
    resource,
    protectedResource,
    allowedOrigins,
    metadataUrl: pilot ? BUILDER_PILOT_METADATA_URL : BUILDER_METADATA_URL,
  };
}

export const BUILDER_ISSUER = 'https://auth.usebaci.com';
export const BUILDER_MCP_HOST = 'mcp.usebaci.com';
export const BUILDER_MCP_ORIGIN = `https://${BUILDER_MCP_HOST}`;
export const BUILDER_MCP_PATH = '/builder/mcp';
export const BUILDER_METADATA_PATH =
  '/.well-known/oauth-protected-resource/builder/mcp';
export const BUILDER_RESOURCE = `${BUILDER_MCP_ORIGIN}${BUILDER_MCP_PATH}`;
export const BUILDER_METADATA_URL = `${BUILDER_MCP_ORIGIN}${BUILDER_METADATA_PATH}`;

export const BUILDER_PILOT_ISSUER = 'https://builder-auth.usebaci.com';
export const BUILDER_PILOT_MCP_HOST = 'builder-mcp.usebaci.com';
export const BUILDER_PILOT_MCP_ORIGIN = `https://${BUILDER_PILOT_MCP_HOST}`;
export const BUILDER_PILOT_RESOURCE = `${BUILDER_PILOT_MCP_ORIGIN}${BUILDER_MCP_PATH}`;
export const BUILDER_PILOT_METADATA_URL = `${BUILDER_PILOT_MCP_ORIGIN}${BUILDER_METADATA_PATH}`;

export const BUILDER_PREVIEW_SESSION_URL =
  'https://usebaci.com/auth/builder-oauth/preview-session';

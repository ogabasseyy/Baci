import { BUILDER_PILOT_MCP_HOST } from './resource';

export function isPrivateBuilderPilot() {
  return (
    process.env.BUILDER_PRIVATE_PILOT === '1' &&
    process.env.NEXT_PUBLIC_ROOT_DOMAIN === BUILDER_PILOT_MCP_HOST
  );
}

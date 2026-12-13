import { describe, expect, it } from 'vitest';
import {
  BUILDER_ISSUER,
  BUILDER_METADATA_URL,
  BUILDER_PILOT_ISSUER,
  BUILDER_PILOT_METADATA_URL,
  BUILDER_PILOT_RESOURCE,
  BUILDER_RESOURCE,
} from './resource';

describe('builder OAuth resource configuration', () => {
  it('preserves the legacy builder issuer, resource, and metadata URL', () => {
    expect(BUILDER_ISSUER).toBe('https://auth.usebaci.com');
    expect(BUILDER_RESOURCE).toBe('https://mcp.usebaci.com/builder/mcp');
    expect(BUILDER_METADATA_URL).toBe(
      'https://mcp.usebaci.com/.well-known/oauth-protected-resource/builder/mcp'
    );
  });

  it('uses a dedicated issuer and resource origin for the private pilot', () => {
    expect(BUILDER_PILOT_ISSUER).toBe('https://builder-auth.usebaci.com');
    expect(BUILDER_PILOT_RESOURCE).toBe(
      'https://builder-mcp.usebaci.com/builder/mcp'
    );
    expect(BUILDER_PILOT_METADATA_URL).toBe(
      'https://builder-mcp.usebaci.com/.well-known/oauth-protected-resource/builder/mcp'
    );
  });
});

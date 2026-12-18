import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { directoryClients } from '../src/lib/builder-connector/directory-clients';
import { BUILDER_PILOT_RESOURCE } from '../src/lib/builder-connector/resource';
import { pilotBuilderTools } from './pilot-builder-tools';
import { pilotExperienceTools } from './pilot-experience-tools';

it('ships only the private builder tools with a dedicated public client', () => {
  const config: unknown = JSON.parse(
    readFileSync(
      new URL('../antigravity-builder-plugin/mcp_config.json', import.meta.url),
      'utf8'
    )
  );
  const [client] = directoryClients({
    BACI_BUILDER_ANTIGRAVITY_ENABLED: 'true',
  });
  const expectedTools = [...pilotBuilderTools, ...pilotExperienceTools];
  expect(config).toEqual({
    mcpServers: {
      builder: {
        serverUrl: BUILDER_PILOT_RESOURCE,
        headers: { 'X-Baci-Builder-Client': 'antigravity' },
        oauth: { clientId: client.id },
        enabledTools: expectedTools,
      },
    },
  });
  expect(client.id).toBe('baci-antigravity-builder-v1');
  for (const name of expectedTools) {
    expect(`mcp_baci_builder_${name}`.length).toBeLessThanOrEqual(64);
    expect(name).not.toMatch(/publish|order|payment/);
  }
});

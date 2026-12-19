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
      author: {
        serverUrl: BUILDER_PILOT_RESOURCE,
        headers: { 'X-Baci-Builder-Client': 'antigravity' },
        oauth: {
          clientId: client.id,
          scopes: ['storefront.read', 'storefront.write'],
        },
        enabledTools: expectedTools,
      },
    },
  });
  expect(client.id).toBe('baci-antigravity-builder-v1');
  for (const name of expectedTools) {
    expect(`mcp_baci_author_${name}`.length).toBeLessThanOrEqual(64);
    expect(name).not.toMatch(/publish|order|payment/);
  }
});

it('guides guarded cart repairs and preserves optional variant selections', () => {
  const skill = readFileSync(
    new URL(
      '../antigravity-builder-plugin/skills/storefront/SKILL.md',
      import.meta.url
    ),
    'utf8'
  );
  expect(skill).toContain('addCapabilities');
  expect(skill).toContain(
    'selectedVariant ? { variantId: selectedVariant.id }'
  );
});

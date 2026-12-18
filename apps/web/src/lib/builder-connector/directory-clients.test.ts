import { expect, it } from 'vitest';
import { directoryClients } from './directory-clients';

it('requires explicit opt-in', () => {
  expect(directoryClients({})).toEqual([]);
  expect(
    directoryClients({ BACI_BUILDER_ANTIGRAVITY_ENABLED: 'false' })
  ).toEqual([]);
});

it('registers Antigravity independently with its exact HTTPS return', () => {
  expect(
    directoryClients({ BACI_BUILDER_ANTIGRAVITY_ENABLED: 'true' })
  ).toEqual([
    {
      id: 'baci-antigravity-builder-v1',
      name: 'Antigravity',
      callbacks: ['https://antigravity.google/oauth-callback'],
    },
  ]);
});

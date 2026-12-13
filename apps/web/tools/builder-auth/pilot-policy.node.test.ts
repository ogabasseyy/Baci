import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builderPilotScopes } from './pilot-policy.ts';

test('pilot exposes only read and write scopes', () => {
  assert.deepEqual(builderPilotScopes, ['storefront.read', 'storefront.write']);
});

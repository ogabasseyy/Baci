import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getOnboardingScope } from './get-onboarding-scope.ts';

test('canonicalizes only exact read and write onboarding scopes with optional OIDC scopes', () => {
  assert.equal(
    getOnboardingScope(
      'storefront.write openid storefront.read offline_access'
    ),
    'offline_access openid storefront.read storefront.write'
  );
  assert.equal(
    getOnboardingScope('storefront.write storefront.read'),
    'storefront.read storefront.write'
  );
  for (const scopes of [
    undefined,
    'storefront.read openid',
    'storefront.write',
    'storefront.read storefront.write storefront.publish',
    'storefront.read storefront.write storefront.write',
    'storefront.read storefront.write email',
  ])
    assert.equal(getOnboardingScope(scopes), undefined);
});

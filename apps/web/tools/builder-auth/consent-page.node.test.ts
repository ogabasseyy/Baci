import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderConsentPage } from './consent-page.ts';

const state = {
  actorUserId: 'actor<&>',
  ownedMerchantId: null,
  requestedScopes: ['storefront.read', 'storefront.write'],
  csrf: 'csrf"<',
  resource: 'https://builder-mcp.usebaci.com/builder/mcp',
};

test('escapes interaction values and offers account creation only for eligible flows', () => {
  const action = '/interaction/example?value="';
  const account = renderConsentPage(state, action);
  assert.match(account, /<h1>Connect your Baci account<\/h1>/);
  assert.match(account, /actor\\u003c\\u0026\\u003e/);
  assert.match(account, /action="\/interaction\/example\?value=\\u0022"/);
  assert.match(account, /name="csrf" value="csrf\\u0022\\u003c"/);
  assert.match(account, /name="create"/);

  const existing = renderConsentPage(
    { ...state, ownedMerchantId: 'store<&>', existingStoreOnly: true },
    action
  );
  assert.match(existing, /<h1>Connect your Baci store<\/h1>/);
  assert.match(existing, /store\\u003c\\u0026\\u003e/);
  assert.doesNotMatch(existing, /name="create"/);
  assert.match(existing, /ChatGPT can renew this connection in the background/);
  assert.doesNotMatch(
    renderConsentPage(
      { ...state, requestedScopes: ['storefront.read'] },
      action
    ),
    /name="create"/
  );
});

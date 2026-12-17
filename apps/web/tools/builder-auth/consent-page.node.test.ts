import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderConsentPage } from './consent-page.ts';
import { buildConsentDecision } from './linking.ts';

const state = {
  actorUserId: 'internal-actor',
  ownedMerchantId: 'internal-shop',
  merchantName: 'Orbit & Co <script>',
  requestedScopes: ['storefront.read', 'storefront.write'],
  csrf: 'csrf"<',
  resource: 'https://builder-mcp.usebaci.com/builder/mcp',
};

test('names the store safely, with one approval and a distinct cancel decision', () => {
  const html = renderConsentPage(
    { ...state, existingStoreOnly: true },
    '/interaction/example?value="'
  );
  assert.match(html, /<h1>Connect Baci to ChatGPT\?<\/h1>/);
  assert.match(html, /Store · <bdi>Orbit/);
  assert.match(html, /Orbit &amp; Co &lt;script&gt;/);
  assert.doesNotMatch(
    html,
    /internal-actor|internal-shop|storefront\.|<script|name="create"/
  );
  assert.match(html, /action="\/interaction\/example\?value=\\u0022"/);
  assert.match(html, /name="csrf" value="csrf\\u0022\\u003c"/);
  assert.equal(html.match(/value="approve"/g)?.length, 1);
  assert.match(html, /value="approve">Connect store/);
  assert.match(html, /value="deny">Cancel/);
  assert.match(html, /view and edit/);
  assert.match(html, /renew/);
  assert.match(html, /publish/i);
});
test('an incomplete merchant can opt in to creating their first store', () => {
  const pending = { ...state, merchantName: null, existingStoreOnly: false };
  const html = renderConsentPage(pending, '/');
  assert.match(html, /type="checkbox" name="create" value="yes"/);
  assert.doesNotMatch(html, /checked|internal-shop/);
  const form = new URLSearchParams({ csrf: pending.csrf, decision: 'approve' });
  assert.equal(buildConsentDecision(pending, form)?.allowCreateStore, false);
  form.set('create', 'yes');
  const decision = buildConsentDecision(pending, form);
  assert.equal(decision?.allowCreateStore, true);
  assert.deepEqual(decision?.allowedMerchantIds, [pending.ownedMerchantId]);
  assert.doesNotMatch(
    renderConsentPage(
      { ...pending, requestedScopes: ['storefront.read'] },
      '/'
    ),
    /name="create"/
  );
});
test('creation stays opt-in and read-only consent never implies editing', () => {
  const account = { ...state, ownedMerchantId: null };
  const html = renderConsentPage(account, '/');
  assert.doesNotMatch(html, /Orbit|checked/);
  assert.match(html, /name="create"/);
  const read = renderConsentPage(
    { ...account, requestedScopes: ['storefront.read'] },
    '/'
  );
  assert.doesNotMatch(read, /name="create"|edit/);
  assert.match(read, /view/);
  const publish = renderConsentPage(
    { ...state, requestedScopes: ['storefront.read', 'storefront.publish'] },
    '/'
  );
  assert.match(publish, /request publication/);
});

test('Muse creation and consent name only the initiating app', () => {
  const html = renderConsentPage(state, '/interaction/example', 'Muse');
  assert.match(html, /Let Muse create/);
  assert.doesNotMatch(html, /ChatGPT/);
});

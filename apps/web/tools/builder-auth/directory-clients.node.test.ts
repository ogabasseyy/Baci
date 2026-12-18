import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { afterEach, test } from 'node:test';
import { exerciseBroker } from './server.test-support.ts';
import { withBrokerFixture } from './server-fixture.test-support.ts';
import { createTestBrowser } from './test-browser.ts';

const initial = { ...process.env };
afterEach(() => {
  for (const key of ['BACI_BUILDER_ANTIGRAVITY_ENABLED']) {
    const value = initial[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
const clients = [
  [
    'Antigravity',
    'baci-antigravity-builder-v1',
    'https://antigravity.google/oauth-callback',
  ],
] as const;
test('directory clients require opt-in and cannot share callbacks', async () => {
  delete process.env.BACI_BUILDER_ANTIGRAVITY_ENABLED;
  for (const enabled of [false, true]) {
    if (enabled) {
      process.env.BACI_BUILDER_ANTIGRAVITY_ENABLED = 'true';
    }
    await withBrokerFixture(
      true,
      async ({ issuer, transportOrigin, resource, callback: primary }) => {
        const { send } = createTestBrowser(issuer, transportOrigin);
        for (const [, id, callback] of clients) {
          for (const uri of [
            primary,
            clients[0][2],
            'https://platform.muse.ai/oauth/credential-test/callback',
          ]) {
            const q = new URLSearchParams({
              client_id: id,
              redirect_uri: uri,
              response_type: 'code',
              scope: 'storefront.read storefront.write',
              code_challenge_method: 'S256',
              code_challenge: randomBytes(32).toString('base64url'),
              resource,
              state: 'test',
              prompt: 'login',
            });
            assert.equal(
              (await send(`/auth?${q}`)).status,
              enabled && uri === callback ? 303 : 400
            );
            if (enabled && uri === callback) {
              q.set('prompt', 'none');
              q.set('response_mode', 'form_post');
              const form = await send(`/auth?${q}`);
              assert.ok(
                form.contentSecurityPolicy?.includes(`form-action ${uri};`)
              );
              assert.ok(form.text.includes(`action="${uri}"`));
              q.delete('code_challenge');
              const rejected = await send(`/auth?${q}`);
              assert.doesNotMatch(rejected.text, /name="code"/);
              assert.match(rejected.text, /invalid_request/);
            }
          }
        }
      }
    );
  }
});
for (const [name, id, callback] of clients)
  test(`${name} isolated owner, consent, refresh, replay and revocation`, async () => {
    process.env.BACI_BUILDER_ANTIGRAVITY_ENABLED = 'true';
    await exerciseBroker(true, false, callback, { id, name });
  });

import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { withBrokerFixture } from './server-fixture.test-support.ts';
import { createTestBrowser } from './test-browser.ts';

test('only the registered ChatGPT form post can execute its pinned callback script', async () => {
  await withBrokerFixture(
    true,
    async ({ issuer, transportOrigin, callback, resource, clientId }) => {
      const { send } = createTestBrowser(issuer, transportOrigin);
      const query = new URLSearchParams({
        client_id: clientId,
        redirect_uri: callback,
        response_type: 'code',
        response_mode: 'form_post',
        prompt: 'none',
        scope: 'openid offline_access storefront.read storefront.write',
        state: 'test-only',
        nonce: 'outer-nonce',
        code_challenge: randomBytes(32).toString('base64url'),
        code_challenge_method: 'S256',
        resource,
      });
      const response = await send(`/auth?${query}`);
      assert.ok(
        response.text.includes(`<form method="post" action="${callback}">`)
      );
      const script = response.text.match(/<script>([^<]+)<\/script>/)?.[1];
      assert.ok(script);
      const hash = createHash('sha256').update(script).digest('base64');
      assert.equal(
        response.contentSecurityPolicy,
        `default-src 'none'; script-src 'sha256-${hash}'; form-action ${callback} https://platform.openai.com/apps-manage/oauth; frame-ancestors 'none'; base-uri 'none'`
      );
      query.set('redirect_uri', `${callback}.invalid`);
      const denied = await send(`/auth?${query}`);
      assert.equal(denied.status, 400);
      assert.doesNotMatch(
        denied.contentSecurityPolicy ?? '',
        /script-src|chatgpt.com|platform.openai.com/
      );
    }
  );
});

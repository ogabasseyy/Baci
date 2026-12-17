import assert from 'node:assert/strict';
import type { createTestBrowser } from './test-browser.ts';

export async function checkRedirectIsolation(
  send: ReturnType<typeof createTestBrowser>['send'],
  wrong: URL,
  primaryId: string,
  primaryCallback: string,
  localClient: boolean,
  museCallback?: string
) {
  wrong.searchParams.set(
    'redirect_uri',
    localClient || museCallback
      ? primaryCallback
      : 'http://127.0.0.1:31589/callback'
  );
  assert.equal((await send(wrong.pathname + wrong.search)).status, 400);
  if (museCallback) {
    wrong.searchParams.set('redirect_uri', `${museCallback}/extra`);
    assert.equal((await send(wrong.pathname + wrong.search)).status, 400);
    wrong.searchParams.set('redirect_uri', museCallback);
    wrong.searchParams.set('client_id', primaryId);
    assert.equal((await send(wrong.pathname + wrong.search)).status, 400);
  } else if (!localClient) {
    wrong.searchParams.set('client_id', 'baci-codex-local-v1');
    assert.equal((await send(wrong.pathname + wrong.search)).status, 400);
  }
  if (localClient) {
    wrong.searchParams.set('redirect_uri', 'http://127.0.0.1:31590/callback');
    assert.equal((await send(wrong.pathname + wrong.search)).status, 400);
  }
}

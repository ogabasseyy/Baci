import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getProductionManifest, hashPublicExpoExtra } from './admin-ota-manifest.mjs';

const runtime = '2.0.639-sdk58-rn0880';
const manifest = { id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', runtimeVersion: runtime };

function multipartFixture(name, value, disposition = '') {
  const delimiter = '--expo-fixture';
  return new Response(
    `${delimiter}\r\nContent-Disposition: form-data; name="${name}"${disposition}\r\n` +
      `Content-Type: application/json\r\n\r\n${JSON.stringify(value)}\r\n${delimiter}--\r\n`,
    { headers: { 'content-type': 'multipart/mixed; boundary="expo-fixture"' } },
  );
}

test('reads both text and File manifest parts from Expo protocol multipart responses', async (t) => {
  for (const disposition of ['', '; filename="manifest.json"']) {
    t.mock.method(globalThis, 'fetch', async () => multipartFixture('manifest', manifest, disposition));
    assert.deepEqual(await getProductionManifest('ios', runtime), manifest);
    t.mock.restoreAll();
  }
});

test('rejects multipart and JSON rollback directives and accepts an empty response', async (t) => {
  const directive = { type: 'rollBackToEmbedded' };
  for (const response of [multipartFixture('directive', directive), Response.json(directive)]) {
    t.mock.method(globalThis, 'fetch', async () => response);
    await assert.rejects(() => getProductionManifest('ios', runtime), { code: 'EXPO_UPDATE_DIRECTIVE' });
    t.mock.restoreAll();
  }
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }));
  assert.equal(await getProductionManifest('ios', runtime), null);
});

test('reports no live update for an explicit no-update directive', async (t) => {
  const directive = { type: 'noUpdateAvailable' };
  for (const response of [multipartFixture('directive', directive), Response.json(directive)]) {
    t.mock.method(globalThis, 'fetch', async () => response);
    assert.equal(await getProductionManifest('ios', runtime), null);
    t.mock.restoreAll();
  }
});

test('hashes resolved Expo extras recursively regardless of serialization order', () => {
  const extra = { router: {}, integration: { first: 1, second: 2 } };
  assert.equal(hashPublicExpoExtra(extra), hashPublicExpoExtra({
    integration: { second: 2, first: 1 }, router: {},
  }));
  assert.notEqual(hashPublicExpoExtra(extra), hashPublicExpoExtra({ ...extra, router: { enabled: true } }));
  assert.equal(hashPublicExpoExtra([]), undefined);
});

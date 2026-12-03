import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import {
  createInteractionState,
  getOnboardingScope,
  readForm,
} from './interaction-state.ts';
import type { AuthStorage } from './storage.ts';

const cookieName = '__Host-baci-builder-link';
const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const pending = {
  uid: 'interaction',
  transaction: { state: 'opaque' },
  stage: 'upstream',
};

test('persists only hash-bound state and consumes it using the secure browser cookie', async () => {
  const records = new Map<string, unknown>();
  const storage = {
    async putTransaction(id: string, browser: string, value: unknown) {
      records.set(`${id}:${browser}`, value);
    },
    async takeTransaction(id: string, browser: string) {
      const key = `${id}:${browser}`;
      const value = records.get(key);
      records.delete(key);
      return value;
    },
  } as AuthStorage;
  const headers = new Map<string, string>();
  const response = {
    setHeader: headers.set.bind(headers),
  } as unknown as ServerResponse;
  const request = (cookie?: string) =>
    ({ headers: { cookie } }) as IncomingMessage;
  const state = createInteractionState(storage);

  await state.put(response, pending);
  const cookie = headers.get('set-cookie') ?? '';
  const match =
    /^__Host-baci-builder-link=([A-Za-z0-9_-]{43}); Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=600$/.exec(
      cookie
    );
  assert.ok(match);
  const secret = match[1];
  assert.deepEqual(
    [...records.entries()],
    [[`${hash(secret)}:${hash(`browser:${secret}`)}`, pending]]
  );
  await assert.rejects(state.take(request()), /Reconnect Baci/);
  await assert.rejects(state.take(request(`${cookieName}=wrong-browser`)));
  assert.deepEqual(
    await state.take(request(`other=value; ${cookieName}=${secret}`)),
    pending
  );
  await assert.rejects(state.take(request(`${cookieName}=${secret}`)));

  state.clear(response);
  assert.equal(
    headers.get('set-cookie'),
    `${cookieName}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
  );
});

test('reads split URL-encoded form data and rejects bodies above the byte limit', async () => {
  const body = (...chunks: string[]) =>
    Readable.from(chunks) as unknown as IncomingMessage;
  const accepted = await readForm(
    body('csrf=code&decision=ap', 'prove&name=My+Store')
  );
  assert.deepEqual(
    [...accepted],
    [
      ['csrf', 'code'],
      ['decision', 'approve'],
      ['name', 'My Store'],
    ]
  );
  assert.equal((await readForm(body('x'.repeat(8192)))).size, 1);
  await assert.rejects(
    readForm(body('x'.repeat(8192), 'x')),
    /Request too large/
  );
});

test('canonicalizes only the exact read and write onboarding scopes with optional OIDC scopes', () => {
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

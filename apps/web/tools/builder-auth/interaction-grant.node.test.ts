import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import type Provider from 'oidc-provider';
import { createInteractionGrantFinalizer } from './interaction-grant.ts';
import type { AuthStorage, NewConnection } from './storage.ts';

const subject = 'a0e1911d-a039-4d5c-aded-b5b0e56dea77';
const merchant = 'e7de7486-e898-4d29-a5a1-471f88fd6368';
const grantId = 'synthetic-provider-grant';
const resource = 'https://mcp.example.test/builder';
const details = {
  params: {
    client_id: 'chatgpt',
    scope: 'openid storefront.read storefront.write',
  },
} as unknown as Awaited<ReturnType<Provider['interactionDetails']>>;
const tokens = {
  accessToken: 'synthetic-access',
  refreshToken: 'synthetic-refresh',
  expiresAt: 123,
};
const decision = {
  scopes: ['storefront.read', 'storefront.write'] as NewConnection['scopes'],
  allowedMerchantIds: [merchant],
  allowCreateStore: false,
};
const req = {} as IncomingMessage;
const res = {} as ServerResponse;

function fixture(failure?: 'connection' | 'finish') {
  const calls: unknown[][] = [];
  const provider = {
    Grant: class {
      constructor(options: unknown) {
        calls.push(['grant', options]);
      }
      addOIDCScope(scopes: string) {
        calls.push(['oidc', scopes]);
      }
      addResourceScope(target: string, scopes: string) {
        calls.push(['resource', target, scopes]);
      }
      async save() {
        calls.push(['save']);
        return grantId;
      }
    },
    async interactionFinished(...args: unknown[]) {
      calls.push(['finish', ...args]);
      if (failure === 'finish') throw Error('provider detail');
    },
  } as unknown as Provider;
  async function createConnection(
    record: NewConnection,
    linkedTokens: typeof tokens
  ) {
    calls.push(['connection', record, linkedTokens]);
    if (failure === 'connection') throw Error('storage detail');
  }
  const storage = {
    createConnection,
    providerAdapter: class {
      constructor(model: string) {
        calls.push(['adapter', model]);
      }
      async revokeByGrantId(id: string) {
        calls.push(['revoke', id]);
      }
    },
  } as unknown as AuthStorage;
  return {
    calls,
    finalizer: createInteractionGrantFinalizer(
      { provider, storage, resource, connectionTtlSeconds: 300 },
      (response) => calls.push(['clear', response])
    ),
  };
}

test('clears state, saves a fresh scoped grant and connection, then completes consent', async () => {
  const { finalizer, calls } = fixture();
  const before = Date.now();
  await finalizer.finishConsent(req, res, details, subject, tokens, decision);
  const [name, row, actualTokens] = calls[5];
  const { connectionId, expiresAt, ...projection } = row as NewConnection;
  assert.equal(name, 'connection');
  assert.match(connectionId, /^[0-9a-f-]{36}$/);
  assert.ok(Date.parse(expiresAt) >= before + 300_000);
  assert.ok(Date.parse(expiresAt) <= Date.now() + 300_000);
  assert.deepEqual(projection, {
    actorUserId: subject,
    providerGrantId: grantId,
    grantVersion: 1,
    ...decision,
  });
  assert.equal(actualTokens, tokens);
  assert.deepEqual(calls.slice(0, 5), [
    ['clear', res],
    ['grant', { accountId: subject, clientId: 'chatgpt' }],
    ['oidc', details.params.scope],
    ['resource', resource, 'storefront.read storefront.write'],
    ['save'],
  ]);
  assert.deepEqual(calls.slice(6), [
    [
      'finish',
      req,
      res,
      { login: { accountId: subject }, consent: { grantId } },
      { mergeWithLastSubmission: false },
    ],
  ]);
});

test('revokes the saved grant after connection or provider failure', async () => {
  for (const failure of ['connection', 'finish'] as const) {
    const { finalizer, calls } = fixture(failure);
    await assert.rejects(
      finalizer.finishConsent(req, res, details, subject, tokens, decision),
      /^Error: Reconnect Baci to continue\.$/
    );
    assert.equal(
      calls.filter(([name]) => name === 'finish').length,
      Number(failure === 'finish')
    );
    assert.deepEqual(calls.slice(-2), [
      ['adapter', 'Grant'],
      ['revoke', grantId],
    ]);
  }
});

test('declines without creating or revoking a grant', async () => {
  const { finalizer, calls } = fixture();
  await finalizer.declineConsent(req, res);
  assert.deepEqual(calls, [
    ['clear', res],
    [
      'finish',
      req,
      res,
      { error: 'access_denied', error_description: 'Connection declined' },
      { mergeWithLastSubmission: false },
    ],
  ]);
});

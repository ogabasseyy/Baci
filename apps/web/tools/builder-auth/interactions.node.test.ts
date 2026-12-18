import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import { builderInteractionPending } from '../../src/schemas/builder-interaction-pending.ts';
import { createInteractionHandler } from './interactions.ts';

function fixture(pending: unknown, clientId?: string) {
  let begins = 0;
  let status = 0;
  let location = '';
  const stored: unknown[] = [];
  const deps = {
    ...(clientId
      ? {
          pilot: { actorUserId: 'pilot', merchantId: 'store' },
          verifyApprovedOnboarding: async () => true,
          createOnboardingStart: () =>
            new URL('https://accounts.example.test/onboard'),
        }
      : {}),
    provider: {
      interactionDetails: async () => ({
        uid: 'new-flow',
        params: {
          resource: 'https://usebaci.com/builder/mcp',
          client_id: clientId,
          scope: clientId
            ? 'storefront.read storefront.write'
            : 'storefront.read',
        },
      }),
    },
    storage: {
      takeTransaction: async () => pending,
      putTransaction: async (_id: string, _browser: string, value: unknown) => {
        stored.push(value);
      },
    },
    upstream: {
      begin: async () => {
        begins++;
        return {
          url: new URL('https://accounts.example.test/authorize'),
          transaction: { state: 'fresh' },
        };
      },
    },
    issuer: 'https://auth.usebaci.com',
    resource: 'https://usebaci.com/builder/mcp',
    supabase: { url: 'https://fixture.supabase.co', anonKey: 'public-fixture' },
    connectionTtlSeconds: 600,
  } as unknown as Parameters<typeof createInteractionHandler>[0];
  const response = {
    setHeader: () => {},
    writeHead: (value: number, headers?: Record<string, string>) => {
      status = value;
      location = headers?.location ?? '';
    },
    end: () => {},
  } as unknown as ServerResponse;
  const request = (method: string) =>
    ({
      method,
      url: '/interaction/new-flow',
      headers: { cookie: '__Host-baci-builder-link=fixture-secret' },
    }) as IncomingMessage;
  return {
    run: (method: string) =>
      createInteractionHandler(deps)(request(method), response),
    state: () => ({ begins, status, location, stored }),
  };
}
test('restarts GET for expired cookies, another flow and abandoned upstream transactions', async () => {
  for (const pending of [
    null,
    { uid: 'old-flow', stage: 'consent', transaction: {} },
    { uid: 'new-flow', stage: 'upstream', transaction: {} },
  ]) {
    const f = fixture(pending);
    assert.equal(await f.run('GET'), true);
    assert.deepEqual(f.state(), {
      begins: 1,
      status: 303,
      location: 'https://accounts.example.test/authorize',
      stored: [
        { uid: 'new-flow', stage: 'upstream', transaction: { state: 'fresh' } },
      ],
    });
  }
});
test('does not restart or accept a POST from a different interaction', async () => {
  const f = fixture({ uid: 'old-flow', stage: 'consent', transaction: {} });
  await assert.rejects(f.run('POST'), /Reconnect Baci/);
  assert.equal(f.state().begins, 0);
  assert.deepEqual(f.state().stored, []);
});

test('parses saved interactions across consent, cancellation and existing broker flows', () => {
  const base = { uid: 'saved-flow', transaction: { state: 'old' } };
  assert.deepEqual(
    builderInteractionPending.parse({ ...base, stage: 'upstream' }),
    {
      ...base,
      stage: 'upstream',
    }
  );
  const cancelled = {
    ...base,
    stage: 'cancelled',
    onboardingClientId: 'chatgpt',
    onboardingState: 'fixture-state',
    onboardingScope: 'storefront.read storefront.write',
  };
  assert.deepEqual(builderInteractionPending.parse(cancelled), cancelled);
  for (const invalid of [
    { stage: 'ready' },
    { onboardingState: '' },
    { tokens: { accessToken: 'partial' } },
  ]) {
    assert.equal(
      builderInteractionPending.safeParse({ ...cancelled, ...invalid }).success,
      false
    );
  }
});

test('Antigravity only starts the existing pilot login while other clients keep onboarding', async () => {
  for (const client of ['antigravity', 'chatgpt', 'muse']) {
    const f = fixture(undefined, `baci-${client}-builder-v1`);
    await f.run('GET');
    assert.equal(
      f.state().location,
      client === 'antigravity'
        ? 'https://accounts.example.test/authorize'
        : 'https://accounts.example.test/onboard'
    );
  }
});

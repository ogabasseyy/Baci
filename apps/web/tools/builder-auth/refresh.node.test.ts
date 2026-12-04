import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SessionState } from './refresh.ts';
import { resolveSession } from './refresh.ts';

const state = (): SessionState => ({
  actorUserId: 'owner',
  connectionId: 'connection',
  grantVersion: 1,
  active: true,
  expiresAt: Date.now() + 600000,
  refreshStarted: false,
  tokens: { accessToken: 'access', refreshToken: 'refresh', expiresAt: 1 },
});
test('refresh rotates only a dedicated session and verifies stable subject', async () => {
  const row = state();
  let saved = false;
  const result = await resolveSession(row, {
    markRefreshing: async () => {
      row.refreshStarted = true;
    },
    save: async (tokens) => {
      row.tokens = tokens;
      saved = true;
    },
    revoke: async () => {
      row.active = false;
    },
    refresh: async () => ({
      accessToken: 'next',
      refreshToken: 'rotated',
      expiresAt: Date.now() + 120000,
    }),
    verifyUser: async () => 'owner',
  });
  assert.equal(result.accessToken, 'next');
  assert(saved);
});
test('lost refresh result, stale in-flight marker and subject mismatch require reconnect without retry', async () => {
  for (const scenario of ['lost', 'marker', 'subject']) {
    const row = state();
    row.refreshStarted = scenario === 'marker';
    let refreshes = 0;
    await assert.rejects(
      resolveSession(row, {
        markRefreshing: async () => {},
        save: async () => {
          throw new Error('must not save');
        },
        revoke: async () => {
          row.active = false;
        },
        refresh: async () => {
          refreshes++;
          if (scenario === 'lost') throw new Error('private provider message');
          return {
            accessToken: 'other',
            refreshToken: 'other',
            expiresAt: Date.now() + 120000,
          };
        },
        verifyUser: async () => 'wrong-owner',
      }),
      /Reconnect/
    );
    assert.equal(row.active, false);
    assert.equal(refreshes, scenario === 'marker' ? 0 : 1);
  }
});
test('expired canonical connection refuses even a fresh upstream token', async () => {
  const row = state();
  row.expiresAt = 1;
  let calls = 0;
  await assert.rejects(
    resolveSession(row, {
      markRefreshing: async () => {},
      save: async () => {},
      revoke: async () => {},
      refresh: async () => {
        calls++;
        return row.tokens;
      },
      verifyUser: async () => 'owner',
    }),
    /Reconnect/
  );
  assert.equal(calls, 0);
});

test('a long verification refreshes a still-valid token before it can expire mid-run', async () => {
  for (const minimumValidityMs of [22 * 60_000 + 40_000, 55 * 60_000]) {
    const row = state();
    row.tokens.expiresAt = Date.now() + 10 * 60_000;
    let refreshes = 0;
    const tokens = await resolveSession(
      row,
      {
        markRefreshing: async () => {},
        save: async () => {},
        revoke: async () => {},
        refresh: async () => {
          refreshes++;
          return {
            accessToken: 'renewed',
            refreshToken: 'rotated',
            expiresAt: Date.now() + 60 * 60_000,
          };
        },
        verifyUser: async () => 'owner',
      },
      minimumValidityMs
    );
    assert.equal(refreshes, 1);
    assert.equal(tokens.accessToken, 'renewed');
  }
});

test('a fresh one-hour upstream token does not refresh for the pilot build window', async () => {
  const row = state();
  row.tokens.expiresAt = Date.now() + 60 * 60_000;
  const tokens = await resolveSession(
    row,
    {
      markRefreshing: async () => {
        throw Error('unexpected refresh');
      },
      save: async () => {
        throw Error('unexpected refresh');
      },
      revoke: async () => {
        throw Error('unexpected revocation');
      },
      refresh: async () => {
        throw Error('unexpected refresh');
      },
      verifyUser: async () => 'owner',
    },
    55 * 60_000
  );
  assert.equal(tokens.accessToken, 'access');
});

import { expect, it, vi } from 'vitest';
import {
  id,
  input,
  native,
  prefix,
} from './web-order-native-oauth-effects.test-helpers';

vi.mock('@/env', () => ({}));

const retainedSql =
  'SELECT jumia_order_private.read_retained_native_oauth_order_selection($1::jsonb) AS result';
const readBackSql =
  'SELECT jumia_order_private.read_back_native_oauth_order_manifest($1::jsonb) AS result';

function fixture() {
  const { window, ready, import: sample } = input();
  const scope = {
    merchantId: window.scope.merchantId,
    integrationId: window.scope.integrationId,
    shopId: window.scope.shopId,
    environment: window.scope.environment,
    connectionType: 'oauth' as const,
    familyId: window.scope.oauthAuthority.familyId,
    grantRevision: window.credentialVersion,
  };
  const selection = {
    windowId: window.leaseId,
    leaseId: window.leaseId,
    credentialVersion: window.credentialVersion,
    priorCursor: window.priorCursor,
    updatedAfter: window.updatedAfter,
    checkpoint: window.updatedBefore,
    expiresAt: Date.now() + 60_000,
    environment: scope.environment,
    row: {
      id: scope.integrationId,
      merchant_id: scope.merchantId,
      shop_id: scope.shopId,
      country_code: null,
      marketplace_key: 'oauth',
      connection_method: 'oauth',
      jumia_authorization_id: null,
      sync_config: { orders: true, stock: false },
      platform: 'jumia',
      is_active: true,
    },
    oauthAuthority: window.scope.oauthAuthority,
  };
  return { scope, window, selection, ready, sample };
}

function recovery(value: unknown) {
  const f = native(value);
  const previous = f.query.getMockImplementation();
  f.query.mockImplementation((sql, values) => {
    if (sql === retainedSql || sql === readBackSql)
      return Promise.resolve({ command: 'SELECT', rows: [{ result: value }] });
    if (!previous) throw Error('Synthetic control command unavailable');
    return previous(sql, values);
  });
  return f;
}

function expectTransaction(
  f: ReturnType<typeof recovery>,
  statement: string,
  request: unknown
) {
  expect(f.query.mock.calls).toHaveLength(5);
  expect(f.query.mock.calls.slice(0, 3)).toEqual(prefix);
  const [text, binds] = f.query.mock.calls[3] ?? [];
  expect(text).toBe(statement);
  expect(binds).toHaveLength(1);
  expect(JSON.parse(String(binds?.[0]))).toEqual(request);
  expect(f.query.mock.calls[4]).toEqual(['COMMIT']);
  expect(f.dispose.mock.calls).toEqual([['reuse']]);
  expect(f.acquire).toHaveBeenCalledExactlyOnceWith(f.signal);
}

it('reads exactly the retained OAuth descriptor with the unchanged scope bound before session acquisition', async () => {
  const { scope, selection } = fixture();
  const f = recovery(selection);
  const detached = { ...scope };
  const delay = Promise.withResolvers<typeof f.session>();
  f.acquire.mockReturnValueOnce(delay.promise);
  const result = f.effects.readRetainedSelection(scope, f.signal);
  expect(f.acquire).toHaveBeenCalledExactlyOnceWith(f.signal);
  scope.familyId = id(9);
  scope.grantRevision = '9';
  delay.resolve(f.session);
  const committed = await result;
  expect(committed).toEqual({ status: 'committed', value: selection });
  expect(Object.isFrozen(committed?.value?.oauthAuthority.orderCountries)).toBe(
    true
  );
  expectTransaction(f, retainedSql, detached);
});

it('reads back the exact original ordered manifest without using first attestation', async () => {
  const { ready, window, sample } = fixture();
  const gh = { ...sample.member, countryCode: 'GH', orderId: 'synthetic-gh' };
  const members = [gh, ...window.members];
  const expected = {
    ...ready,
    members: [{ ...gh, status: 'pending' }, ...ready.members],
  };
  const request = { ...window, members };
  const f = recovery(expected);
  expect(await f.effects.readBackVerifiedManifest(request, f.signal)).toEqual({
    status: 'committed',
    value: expected,
  });
  expectTransaction(f, readBackSql, request);
});

it.each([
  'selection',
  'manifest',
] as const)('distinguishes a committed SQL NULL from an uncertain %s read', async (kind) => {
  const { scope, window } = fixture();
  const f = recovery(null);
  const run = (job: typeof f) =>
    kind === 'selection'
      ? job.effects.readRetainedSelection(scope, job.signal)
      : job.effects.readBackVerifiedManifest(window, job.signal);
  expect(await run(f)).toEqual({ status: 'committed', value: null });
  expectTransaction(
    f,
    kind === 'selection' ? retainedSql : readBackSql,
    kind === 'selection' ? scope : window
  );

  const lost = recovery(null);
  lost.dispose.mockReturnValueOnce(false);
  expect(await run(lost)).toBeNull();
  expect(lost.acquire).toHaveBeenCalledTimes(1);
  expect(lost.query).toHaveBeenCalledTimes(5);
  expect(lost.dispose.mock.calls).toEqual([['reuse']]);
});

it('holds malformed retained nominations before acquiring any session', async () => {
  const { scope } = fixture();
  const f = recovery(null);
  const accessor = vi.fn(() => id(5));
  const inherited = Object.create(scope) as typeof scope;
  for (const bad of [
    { ...scope, market: 'synthetic-extra-field' },
    { ...scope, shopId: id(4).toUpperCase() },
    { ...scope, merchantId: '00000000-0000-0000-0000-000000000000' },
    { ...scope, grantRevision: '01' },
    { ...scope, grantRevision: '9223372036854775808' },
    {
      ...scope,
      connectionType: 'self_authorization',
    } as unknown as typeof scope,
    Object.defineProperty({ ...scope }, 'familyId', { get: accessor }),
    inherited,
  ]) {
    expect(await f.effects.readRetainedSelection(bad, f.signal)).toBeNull();
  }
  expect(accessor).not.toHaveBeenCalled();
  expect(f.acquire).not.toHaveBeenCalled();
});

it.each([
  'scope',
  'family',
  'revision',
  'environment',
  'issue IDs',
  'expiry',
  'receipt fields',
] as const)('discards an unbound retained result (%s) before COMMIT', async (mismatch) => {
  const { scope, selection } = fixture();
  const edits = {
    scope: { row: { ...selection.row, merchant_id: id(9) } },
    family: {
      oauthAuthority: { ...selection.oauthAuthority, familyId: id(9) },
    },
    revision: {
      credentialVersion: '9',
      oauthAuthority: { ...selection.oauthAuthority, credentialVersion: '9' },
    },
    environment: { environment: 'production' },
    'issue IDs': { windowId: id(9) },
    expiry: { expiresAt: Date.now() - 1 },
    'receipt fields': { secret: 'synthetic forbidden projection' },
  };
  const f = recovery({ ...selection, ...edits[mismatch] });
  expect(await f.effects.readRetainedSelection(scope, f.signal)).toBeNull();
  expect(f.query).toHaveBeenCalledTimes(4);
  expect(f.dispose.mock.calls).toEqual([['discard']]);
});

it.each([
  'held marker',
  'changed country',
  'unknown member status',
  'different window',
] as const)('discards an unproven manifest readback (%s) before COMMIT', async (mismatch) => {
  const { window, ready, sample } = fixture();
  const alternatives = {
    'held marker': { status: 'held', reason: 'manifest_limit' },
    'changed country': {
      ...ready,
      members: [{ ...sample.member, countryCode: 'GH', status: 'pending' }],
    },
    'unknown member status': {
      ...ready,
      members: [{ ...sample.member, status: 'carried' }],
    },
    'different window': { ...ready, updatedBefore: '2026-04-25T08:10:01Z' },
  };
  const f = recovery(alternatives[mismatch]);
  expect(await f.effects.readBackVerifiedManifest(window, f.signal)).toBeNull();
  expect(f.query.mock.calls[3]?.[0]).toBe(readBackSql);
  expect(f.query).toHaveBeenCalledTimes(4);
  expect(f.dispose.mock.calls).toEqual([['discard']]);
});

it('preserves exact certified completion in the fixed retained readback', async () => {
  const { window, ready, sample } = fixture();
  const certified = {
    ...ready,
    members: [{ ...sample.member, status: 'completed' }],
  };
  const f = recovery(certified);
  expect(await f.effects.readBackVerifiedManifest(window, f.signal)).toEqual({
    status: 'committed',
    value: certified,
  });
  expectTransaction(f, readBackSql, window);
});

it('rejects manifest overflow rather than choosing first attestation to set a held marker', async () => {
  const { window, sample } = fixture();
  const f = recovery({ status: 'held', reason: 'member_item_limit' });
  const request = {
    ...window,
    members: [{ ...sample.member, totalItems: 129 }],
  };
  expect(
    await f.effects.readBackVerifiedManifest(request, f.signal)
  ).toBeNull();
  expect(f.acquire).not.toHaveBeenCalled();
});

it('withholds a retained selection that expires during native COMMIT', async () => {
  const { scope, selection } = fixture();
  using clock = vi
    .spyOn(Date, 'now')
    .mockReturnValue(selection.expiresAt - 60_000);
  const f = recovery(selection);
  const commit = f.hold('COMMIT');
  const effect = f.effects.readRetainedSelection(scope, f.signal);
  expect(
    await Promise.race([
      commit.entered.then(() => 'commit'),
      effect.then(() => 'returned'),
    ])
  ).toBe('commit');
  clock.mockReturnValue(selection.expiresAt);
  f.setStatus('I');
  commit.reply({ command: 'COMMIT', rows: [] });
  expect(await effect).toBeNull();
  expect(f.dispose.mock.calls).toEqual([['reuse']]);
});

it('does not expose a readback projection before commit or after abort', async () => {
  const { window, ready } = fixture();
  const f = recovery(ready);
  const commit = f.hold('COMMIT');
  const effect = f.effects.readBackVerifiedManifest(window, f.signal);
  expect(
    await Promise.race([
      commit.entered.then(() => 'commit'),
      effect.then(() => 'returned'),
    ])
  ).toBe('commit');
  expect(f.dispose).not.toHaveBeenCalled();
  f.controller.abort();
  expect(await effect).toBeNull();
  f.setStatus('I');
  commit.reply({ command: 'COMMIT', rows: [] });
  await Promise.resolve();
  expect(f.acquire).toHaveBeenCalledTimes(1);
  expect(f.query).toHaveBeenCalledTimes(5);
  expect(f.dispose.mock.calls).toEqual([['discard']]);
});

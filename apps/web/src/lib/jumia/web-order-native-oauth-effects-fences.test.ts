import { expect, it, vi } from 'vitest';
import {
  attestSql,
  canonical,
  finishSql,
  id,
  importSql,
  input,
  native,
  prefix,
} from './web-order-native-oauth-effects.test-helpers';

vi.mock('@/env', () => ({}));

it('snapshots the complete import binding before waiting for a native session', async () => {
  const sample = input('GH');
  const f = native(canonical);
  const lent = Promise.withResolvers<typeof f.session>();
  f.acquire.mockReturnValueOnce(lent.promise);
  const pending = f.effects.importOrder(sample.import, f.signal);
  expect(f.acquire).toHaveBeenCalledExactlyOnceWith(f.signal);
  sample.import.leaseId = id(9);
  sample.import.itemsSample.items[0].id = 'edited-after-acquire';
  lent.resolve(f.session);
  expect(await pending).toEqual({ status: 'committed', value: canonical });
  const [sql, values] = f.query.mock.calls[3] ?? [];
  expect(sql).toBe(importSql);
  expect(values?.[0]).toBe(id(3));
  expect(JSON.parse(String(values?.[6]))).toMatchObject({
    countryCode: 'GH',
    itemAuthorities: [{ orderItemId: 'item-2' }, { orderItemId: 'item-1' }],
  });
});

it('uses the original validated window to check the attestation response', async () => {
  const sample = input();
  const f = native(sample.ready);
  const lent = Promise.withResolvers<typeof f.session>();
  f.acquire.mockReturnValueOnce(lent.promise);
  const pending = f.effects.attest(sample.window, f.signal);
  const request: unknown = structuredClone(sample.window);
  sample.window.members[0].countryCode = 'GH';
  sample.window.leaseId = id(9);
  lent.resolve(f.session);
  expect(await pending).toEqual({ status: 'committed', value: sample.ready });
  const [sql, values] = f.query.mock.calls[3] ?? [];
  expect(sql).toBe(attestSql);
  expect(JSON.parse(String(values?.[0]))).toEqual(request);
});

it('does nothing when already canceled; destroys a session lent after cancellation', async () => {
  const sample = input();
  const prior = native(true);
  prior.controller.abort();
  expect(await prior.effects.finish(sample.finish, prior.signal)).toBeNull();
  expect(prior.acquire).not.toHaveBeenCalled();

  const f = native(true);
  const lent = Promise.withResolvers<typeof f.session>();
  f.acquire.mockReturnValueOnce(lent.promise);
  const pending = f.effects.finish(sample.finish, f.signal);
  expect(f.acquire).toHaveBeenCalledExactlyOnceWith(f.signal);
  f.controller.abort();
  expect(await pending).toBeNull();
  lent.resolve(f.session);
  await Promise.resolve();
  expect(f.query).not.toHaveBeenCalled();
  expect(f.dispose.mock.calls).toEqual([['discard']]);
});

it.each([
  finishSql,
  'COMMIT',
])('does not use a late native response when canceled during %s', async (at) => {
  const sample = input();
  const f = native(true);
  const hung = f.hold(at);
  const pending = f.effects.finish(sample.finish, f.signal);
  expect(
    await Promise.race([
      hung.entered.then(() => 'waiting'),
      pending.then(() => 'held'),
    ])
  ).toBe('waiting');
  f.controller.abort();
  expect(await pending).toBeNull();
  f.setStatus('I');
  hung.reply({ command: 'COMMIT', rows: [] });
  await Promise.resolve();
  expect(f.acquire).toHaveBeenCalledTimes(1);
  expect(f.query).toHaveBeenCalledTimes(at === 'COMMIT' ? 5 : 4);
  expect(f.dispose.mock.calls).toEqual([['discard']]);
});

it('does not attach to a busy session or use fsync-off', async () => {
  const sample = input();
  const busy = native(true);
  busy.setStatus('T');
  expect(await busy.effects.finish(sample.finish, busy.signal)).toBeNull();
  expect(busy.query).not.toHaveBeenCalled();
  expect(busy.dispose.mock.calls).toEqual([['discard']]);

  const unsynced = native(true);
  const normal = unsynced.query.getMockImplementation();
  unsynced.query.mockImplementation((sql, values) =>
    sql === 'SHOW fsync' || !normal
      ? Promise.resolve({ command: 'SHOW', rows: [{ fsync: 'off' }] })
      : normal(sql, values)
  );
  expect(
    await unsynced.effects.finish(sample.finish, unsynced.signal)
  ).toBeNull();
  expect(unsynced.query.mock.calls).toEqual(prefix);
  expect(unsynced.dispose.mock.calls).toEqual([['discard']]);
});

it.each([
  'lost',
  'in transaction',
  'rollback tag',
] as const)('holds an unconfirmed COMMIT (%s) without retry or fallback', async (fault) => {
  const sample = input();
  const f = native(null);
  const normal = f.query.getMockImplementation();
  f.query.mockImplementation((sql, values) => {
    if (sql !== 'COMMIT' && normal) return normal(sql, values);
    if (fault === 'lost')
      return Promise.reject(new Error('masked native error'));
    if (fault === 'rollback tag') f.setStatus('I');
    return Promise.resolve({
      command: fault === 'rollback tag' ? 'ROLLBACK' : 'COMMIT',
      rows: [],
    });
  });
  expect(await f.effects.finish(sample.finish, f.signal)).toBeNull();
  expect(f.acquire).toHaveBeenCalledTimes(1);
  expect(f.query.mock.calls).toHaveLength(5);
  expect(f.dispose.mock.calls).toEqual([['discard']]);
});

it.each([
  'false',
  'throw',
  'cancels',
] as const)('withholds a committed value when disposition is %s', async (fault) => {
  const f = native(true);
  f.dispose.mockImplementation(() => {
    if (fault === 'throw') throw new Error('masked native error');
    if (fault === 'cancels') f.controller.abort();
    return fault === 'cancels';
  });
  expect(await f.effects.finish(input().finish, f.signal)).toBeNull();
  expect(f.query).toHaveBeenCalledTimes(5);
  expect(f.dispose.mock.calls).toEqual([['reuse']]);
});

it('drains a late rejection from a plain native disposer without accepting it', async () => {
  const f = native(true);
  const release = Promise.withResolvers<never>();
  const disposition = vi.fn();
  f.acquire.mockResolvedValueOnce({
    ...f.session,
    dispose(kind) {
      // A Vitest spy would attach its own rejection handler to a returned
      // promise. Record only the disposition through the spy.
      disposition(kind);
      return release.promise as unknown as boolean;
    },
  });
  expect(await f.effects.finish(input().finish, f.signal)).toBeNull();
  expect(f.query).toHaveBeenCalledTimes(5);
  expect(disposition.mock.calls).toEqual([['reuse']]);
  release.reject(new Error('synthetic late native disposition rejection'));
  await new Promise<void>((done) => setImmediate(done));
});

it.each([
  'multiple rows',
  'blank row',
  'nonboolean',
  'accessor',
] as const)('discards malformed SQL scalar (%s) before COMMIT', async (fault) => {
  const f = native(true);
  const read = vi.fn(() => true);
  const normal = f.query.getMockImplementation();
  const rows = {
    'multiple rows': [{ result: true }, { result: false }],
    'blank row': [{}],
    nonboolean: [{ result: 'true' }],
    accessor: [
      Object.defineProperty({}, 'result', { get: read, enumerable: true }),
    ],
  }[fault];
  f.query.mockImplementation((sql, values) =>
    sql === finishSql || !normal
      ? Promise.resolve({ command: 'SELECT', rows })
      : normal(sql, values)
  );
  expect(await f.effects.finish(input().finish, f.signal)).toBeNull();
  expect(read).not.toHaveBeenCalled();
  expect(f.query).toHaveBeenCalledTimes(4);
  expect(f.dispose.mock.calls).toEqual([['discard']]);
});

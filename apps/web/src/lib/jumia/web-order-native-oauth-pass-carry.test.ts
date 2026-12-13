import { afterEach, describe, expect, it, vi } from 'vitest';
import { id } from './web-order-native-oauth-effects.test-helpers';
import { ready, run, setup } from './web-order-native-oauth-pass.test-helpers';

function mixed(window: unknown) {
  const value = ready(window);
  const carried = value.members[0];
  if (carried?.orderId !== 'ng-order') throw Error('Wrong synthetic manifest');
  carried.status = 'completed';
  return value;
}

function carriedJob(mode: 'first' | 'retained' = 'first') {
  const job = setup(mode);
  job.sqlValues.set('attest', (args) => mixed(JSON.parse(String(args[0]))));
  job.ports.readBackNativeOAuthOrderManifest.mockImplementation((window) =>
    Promise.resolve({ status: 'committed', value: mixed(window) })
  );
  return job;
}

afterEach(() => vi.useRealTimers());

describe('certified OAuth carried completion', () => {
  it.each([
    'first',
    'retained',
  ] as const)('processes a certified mix in %s mode with fresh samples and only one new send', async (mode) => {
    const job = carriedJob(mode);
    expect(await run(job)).toBe(true);
    expect(job.ports.reserveVendorSlot).toHaveBeenCalledTimes(3);
    expect(
      job.ports.sendVendorRead.mock.calls.map(([url]) =>
        new URL(url).searchParams.get('orderId')
      )
    ).toEqual([null, 'ng-order', 'gh-order']);
    expect(job.queries.map(({ phase }) => phase)).toEqual([
      ...(mode === 'first' ? ['attest'] : []),
      'carry',
      'import',
      'claim',
      'confirm',
      'finish',
    ]);
    expect(job.ports.readBackNativeOAuthOrderManifest).toHaveBeenCalledTimes(
      mode === 'first' ? 0 : 1
    );
    const carry = job.queries.find(({ phase }) => phase === 'carry')?.args;
    expect(carry?.slice(0, 3)).toEqual([
      id(3),
      'ng-order',
      expect.stringMatching(/^v1:sha256:[0-9a-f]{64}$/),
    ]);
    expect(JSON.parse(String(carry?.[5]))).toMatchObject({
      jumia_order_number: '101',
      items: [{ id: 'ng-order-item' }],
    });
    expect(JSON.parse(String(carry?.[6]))).toEqual({
      shopId: id(4),
      countryCode: 'NG',
      itemAuthorities: [
        { orderItemId: 'ng-order-item', shopId: id(4), countryCode: 'NG' },
      ],
    });
    expect(
      job.queries.find(({ phase }) => phase === 'import')?.args.slice(0, 2)
    ).toEqual([id(3), 'gh-order']);
    expect(job.ports.sendNotification).toHaveBeenCalledExactlyOnceWith(
      {
        leaseId: id(3),
        canonicalId: id(7),
        jumiaOrderId: 'gh-order',
      },
      expect.any(AbortSignal)
    );
    expect(job.events.indexOf('commit:carry')).toBeLessThan(
      job.events.indexOf('select:import')
    );
  });

  it.each([
    'null',
    'false',
    'unknown',
    'lost COMMIT',
  ] as const)('holds a %s carry without import, notification, finish, or a repeat', async (scenario) => {
    const job = carriedJob();
    if (scenario === 'lost COMMIT') job.losses.add('carry');
    else
      job.sqlValues.set(
        'carry',
        () =>
          ({
            null: null,
            false: false,
            unknown: { status: 'completed' },
          })[scenario]
      );
    expect(await run(job)).toBe(false);
    expect(job.queries.map(({ phase }) => phase)).toEqual(['attest', 'carry']);
    expect(job.events.filter((event) => event === 'commit:carry')).toHaveLength(
      scenario === 'unknown' ? 0 : 1
    );
    expect(job.ports.sendNotification).not.toHaveBeenCalled();
  });

  it.each([
    'orderId',
    'number',
    'item country',
  ] as const)('holds when the fresh carried sample changes %s', async (mismatch) => {
    const job = carriedJob();
    const original = job.orders[0];
    if (!original) throw Error('No synthetic order');
    const sample = job.sample(original);
    const wrong = {
      orderId: { ...sample, orderId: 'wrong-order' },
      number: { ...sample, orderNumber: 'wrong-number' },
      'item country': {
        ...sample,
        items: sample.items.map((item) => ({
          ...item,
          country: { code: 'GH', name: 'Ghana', currencyCode: 'GHS' },
        })),
      },
    }[mismatch];
    job.itemSamples.set(original.id, wrong);
    expect(await run(job)).toBe(false);
    expect(job.events.filter((event) => event.startsWith('read:'))).toEqual([
      'read:/orders',
      'read:/orders/items',
    ]);
    expect(job.queries.map(({ phase }) => phase)).toEqual(['attest']);
    expect(job.ports.sendNotification).not.toHaveBeenCalled();
  });

  it.each([
    'listing fingerprint',
    'merchant scope',
  ] as const)('rejects a carried verdict with changed %s before member reads', async (mismatch) => {
    const job = carriedJob('retained');
    job.ports.readBackNativeOAuthOrderManifest.mockImplementation((window) => {
      const value = mixed(window);
      const carried = value.members[0];
      if (!carried) throw Error('No synthetic carried member');
      if (mismatch === 'listing fingerprint')
        carried.listingFingerprint = `v1:sha256:${'a'.repeat(64)}`;
      return Promise.resolve({
        status: 'committed',
        value:
          mismatch === 'merchant scope'
            ? { ...value, scope: { ...window.scope, merchantId: id(99) } }
            : value,
      });
    });
    expect(await run(job)).toBe(false);
    expect(job.ports.sendVendorRead).toHaveBeenCalledTimes(1);
    expect(job.ports.acquireSession).not.toHaveBeenCalled();
    expect(job.ports.sendNotification).not.toHaveBeenCalled();
  });

  it('compares a changed but well-formed item through SQL instead of an old local copy', async () => {
    const job = carriedJob();
    const original = job.orders[0];
    if (!original) throw Error('No synthetic order');
    const sample = job.sample(original);
    job.itemSamples.set(original.id, {
      ...sample,
      items: sample.items.map((item) => ({ ...item, paidPrice: 27.11 })),
    });
    job.sqlValues.set(
      'carry',
      (args) => JSON.parse(String(args[4]))[0].price !== 27.11
    );
    expect(await run(job)).toBe(false);
    expect(job.queries.map(({ phase }) => phase)).toEqual(['attest', 'carry']);
    expect(job.ports.sendNotification).not.toHaveBeenCalled();
  });

  it('keeps stale item data from reaching carry after the original lease deadline', async () => {
    const job = carriedJob();
    const wire = job.ports.sendVendorRead.getMockImplementation();
    job.ports.sendVendorRead.mockImplementation(async (...parameters) => {
      const response = await wire?.(...parameters);
      if (new URL(parameters[0]).pathname === '/orders/items')
        vi.setSystemTime(job.selection.expiresAt + 1);
      if (!response) throw Error('No synthetic response');
      return response;
    });
    expect(await run(job)).toBe(false);
    expect(job.events.at(-1)).toBe('read:/orders/items');
    expect(job.queries.map(({ phase }) => phase)).toEqual(['attest']);
    expect(job.ports.sendNotification).not.toHaveBeenCalled();
  });
});

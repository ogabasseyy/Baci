import { describe, expect, it } from 'vitest';
import { id } from './web-order-native-oauth-effects.test-helpers';
import { ready, run, setup } from './web-order-native-oauth-pass.test-helpers';

describe('one dormant native OAuth order pass', () => {
  it('fully composes two countries, actual response echoes, metered reads and committed effects', async () => {
    const job = setup();
    expect(await run(job)).toBe(true);
    expect(job.events).toEqual([
      'reserve',
      'read:/orders',
      'select:attest',
      'commit:attest',
      'reserve',
      'read:/orders/items',
      'select:import',
      'commit:import',
      'select:claim',
      'commit:claim',
      'send:ng-order',
      'select:confirm',
      'commit:confirm',
      'reserve',
      'read:/orders/items',
      'select:import',
      'commit:import',
      'select:claim',
      'commit:claim',
      'send:gh-order',
      'select:confirm',
      'commit:confirm',
      'select:finish',
      'commit:finish',
    ]);
    expect(job.ports.reserveVendorSlot).toHaveBeenCalledTimes(3);
    expect(job.ports.readBackNativeOAuthOrderManifest).not.toHaveBeenCalled();
    expect(job.dispositions).toEqual(Array.from({ length: 8 }, () => 'reuse'));
    const sent = job.ports.sendVendorRead.mock.calls;
    const listing = new URL(sent[0]?.[0] ?? '');
    expect(listing.searchParams.get('updatedAfter')).toBe(
      job.selection.updatedAfter
    );
    expect(listing.searchParams.get('updatedBefore')).toBe(
      job.selection.checkpoint
    );
    expect(
      sent.map(([url]) => new URL(url).searchParams.get('orderId'))
    ).toEqual([null, 'ng-order', 'gh-order']);
    for (const [, init] of sent) {
      expect(init).toMatchObject({
        method: 'GET',
        redirect: 'error',
        headers: { authorization: 'Bearer synthetic-order-token' },
      });
    }
    const imported = job.queries.filter(({ phase }) => phase === 'import');
    for (const [index, { args }] of imported.entries()) {
      const expected = [
        { orderId: 'ng-order', countryCode: 'NG', number: '101' },
        { orderId: 'gh-order', countryCode: 'GH', number: '202' },
      ][index];
      if (!expected) throw Error('Unexpected synthetic order');
      const { orderId, countryCode, number } = expected;
      const member = JSON.parse(String(job.queries[0]?.args[0])).members[index];
      expect(args.slice(0, 3)).toEqual([
        id(3),
        orderId,
        member.listingFingerprint,
      ]);
      expect(member).toMatchObject({
        orderId,
        countryCode,
        updatedAt: '2026-04-25T08:02:00.000Z',
        totalItems: 1,
      });
      expect(JSON.parse(String(args[5]))).toMatchObject({
        jumia_order_number: number,
        items: [{ id: `${orderId}-item` }],
      });
      expect(JSON.parse(String(args[6]))).toEqual({
        shopId: id(4),
        countryCode,
        itemAuthorities: [
          { orderItemId: `${orderId}-item`, shopId: id(4), countryCode },
        ],
      });
    }
    expect(
      job.queries
        .filter(({ phase }) => phase === 'claim')
        .map(({ args }) => args)
    ).toEqual([
      [id(3), 'ng-order', id(6)],
      [id(3), 'gh-order', id(7)],
    ]);
    expect(
      job.queries
        .filter(({ phase }) => phase === 'confirm')
        .map(({ args }) => args)
    ).toEqual([
      [id(3), 'ng-order', id(6), id(8)],
      [id(3), 'gh-order', id(7), id(8)],
    ]);
    expect(job.queries.at(-1)?.args).toEqual([id(3), job.selection.checkpoint]);
  });

  it('uses only the named retained attester and skips a committed earlier delivery', async () => {
    const job = setup('retained');
    job.priorDelivered.add('ng-order');
    expect(await run(job)).toBe(true);
    expect(job.ports.readBackNativeOAuthOrderManifest).toHaveBeenCalledTimes(1);
    expect(job.queries.map(({ phase }) => phase)).toEqual([
      'import',
      'claim',
      'import',
      'claim',
      'confirm',
      'finish',
    ]);
    expect(job.ports.sendNotification).toHaveBeenCalledExactlyOnceWith(
      { leaseId: id(3), jumiaOrderId: 'gh-order', canonicalId: id(7) },
      expect.any(AbortSignal)
    );
  });

  it('paginates only within the same fixed listing, metering every page', async () => {
    const job = setup();
    job.priorDelivered.add('ng-order').add('gh-order');
    job.listingPages.push(
      {
        orders: job.orders.slice(0, 1),
        isLastPage: false,
        nextToken: 'next-page',
      },
      { orders: job.orders.slice(1), isLastPage: true, nextToken: null }
    );
    expect(await run(job)).toBe(true);
    const urls = job.ports.sendVendorRead.mock.calls.map(
      ([url]) => new URL(url)
    );
    expect(urls.map(({ pathname }) => pathname)).toEqual([
      '/orders',
      '/orders',
      '/orders/items',
      '/orders/items',
    ]);
    expect(
      urls.slice(0, 2).map(({ searchParams }) => searchParams.get('token'))
    ).toEqual([null, 'next-page']);
    expect(
      urls
        .slice(0, 2)
        .map(({ searchParams }) => searchParams.get('updatedBefore'))
    ).toEqual([job.selection.checkpoint, job.selection.checkpoint]);
    expect(job.ports.reserveVendorSlot).toHaveBeenCalledTimes(4);
    expect(job.queries.filter(({ phase }) => phase === 'attest')).toHaveLength(
      1
    );
  });

  it.each([
    'null',
    'unknown',
    'unknown member status',
    'crossed-country',
  ] as const)('holds retained %s evidence with no first-attest fallback or member read', async (kind) => {
    const job = setup('retained');
    job.ports.readBackNativeOAuthOrderManifest.mockImplementationOnce(
      async (window) => {
        if (kind === 'null') return null;
        const value = ready(
          window,
          kind === 'unknown member status' ? 'carried' : 'pending'
        );
        if (kind === 'crossed-country' && value.members[0])
          value.members[0].countryCode = 'GH';
        return { status: kind === 'unknown' ? 'unknown' : 'committed', value };
      }
    );
    expect(await run(job)).toBe(false);
    expect(job.events).toEqual(['reserve', 'read:/orders']);
    expect(job.ports.acquireSession).not.toHaveBeenCalled();
    expect(job.ports.readBackNativeOAuthOrderManifest).toHaveBeenCalledTimes(1);
  });

  it.each([
    'attest',
    'import',
    'claim',
    'confirm',
    'finish',
  ] as const)('does not advance or replay when the %s transaction commit reply is lost', async (phase) => {
    const job = setup();
    job.losses.add(phase);
    expect(await run(job)).toBe(false);
    expect(job.events.at(-1)).toBe(`commit:${phase}`);
    expect(
      job.events.filter((entry) => entry === `commit:${phase}`)
    ).toHaveLength(1);
    expect(job.dispositions.at(-1)).toBe('discard');
    expect(job.ports.readBackNativeOAuthOrderManifest).not.toHaveBeenCalled();
  });

  it('does not confirm or retry an unknown notification send', async () => {
    const job = setup();
    job.ports.sendNotification.mockRejectedValueOnce(Error('Unknown send'));
    expect(await run(job)).toBe(false);
    expect(job.ports.sendNotification).toHaveBeenCalledTimes(1);
    expect(job.queries.map(({ phase }) => phase)).toEqual([
      'attest',
      'import',
      'claim',
    ]);
  });

  it('does not confirm a non-literal sender acknowledgement', async () => {
    const job = setup();
    job.ports.sendNotification.mockResolvedValueOnce({ status: 'delivered' });
    expect(await run(job)).toBe(false);
    expect(job.ports.sendNotification).toHaveBeenCalledTimes(1);
    expect(job.queries.map(({ phase }) => phase)).toEqual([
      'attest',
      'import',
      'claim',
    ]);
  });

  it('requires literal committed positive finish', async () => {
    const job = setup();
    job.sqlValues.set('finish', () => false);
    expect(await run(job)).toBe(false);
    expect(
      job.events.filter((entry) => entry === 'commit:finish')
    ).toHaveLength(1);
  });

  it.each([
    'orderId',
    'orderNumber',
  ] as const)('holds a crossed item response %s', async (key) => {
    const job = setup();
    const first = job.orders[0];
    if (!first) throw Error('No synthetic order');
    job.itemSamples.set(first.id, { ...job.sample(first), [key]: 'crossed' });
    expect(await run(job)).toBe(false);
    expect(job.ports.reserveVendorSlot).toHaveBeenCalledTimes(2);
    expect(job.ports.sendVendorRead).toHaveBeenCalledTimes(2);
    expect(job.queries.map(({ phase }) => phase)).toEqual(['attest']);
  });
});

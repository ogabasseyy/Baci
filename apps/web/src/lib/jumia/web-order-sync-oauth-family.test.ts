import { expect, it, vi } from 'vitest';
import { item, order } from './order-sync.test-helpers';
import {
  isJumiaOAuthOrderItemInScope,
  parseJumiaOAuthOrderScope,
} from './web-order-oauth-scope';
import {
  canonicalId,
  checkpoint,
  empty,
  leaseId,
  nativeOAuthSelection,
  readyWindow,
  row,
  setup,
} from './web-order-sync.test-helpers';
import type { JumiaWebOrderCredentialScope } from './web-order-sync-credential';

vi.mock('@/env', () => ({}));
vi.mock('node:timers/promises', () => ({ setTimeout: async () => undefined }));

const issued = nativeOAuthSelection();
const { oauthAuthority, row: oauthRow } = issued;
const { shopId } = oauthAuthority;
const otherId = 'f3333333-3333-4333-8333-333333333333';
const boundScope = {
  merchantId: row.merchant_id,
  integrationId: row.id,
  environment: 'staging',
  shopId,
  authorizationId: null,
  countryCode: null,
  marketplaceKey: 'oauth',
  oauthAuthority,
};
const ng = { ...order, shopIds: [shopId] };
const gh = {
  ...ng,
  id: 'jumia-order-2',
  number: '67890',
  country: { code: 'GH', name: 'Ghana', currencyCode: 'GHS' },
};
const page = (orders = [ng, gh]) => ({ ...empty, orders });
const items = (member: typeof order, country = member.country) => ({
  orderId: member.id,
  orderNumber: member.number,
  items: [{ ...item, shopId, country }],
});

function familyJob() {
  const job = setup();
  job.ports.selectActiveIntegrations.mockResolvedValueOnce([
    nativeOAuthSelection(),
  ]);
  return job;
}

it('pins the observed family and attests both countries on shop-only list pages', async () => {
  const job = familyJob();
  job.reply(
    { ...page([ng]), isLastPage: false, nextToken: 'next-window-page' },
    page([gh]),
    items(ng),
    items(gh)
  );
  job.ports.persistCanonicalOrderAndItems.mockImplementation(
    async (_lease, member) => ({ canonicalId, jumiaOrderId: member.id })
  );

  await expect(job.run()).resolves.toEqual({ failed: false, stockHeld: 0 });

  const { ports } = job;
  expect(ports.loadCredential).toHaveBeenCalledExactlyOnceWith(
    boundScope,
    expect.any(AbortSignal),
    leaseId,
    '1'
  );
  const chosen = ports.loadCredential.mock.calls[0]?.[0];
  expect(Object.isFrozen(chosen)).toBe(true);
  expect(Object.isFrozen(chosen?.oauthAuthority)).toBe(true);
  expect(Object.isFrozen(chosen?.oauthAuthority?.orderCountries)).toBe(true);
  const queries = ports.sendVendorRead.mock.calls.map(([url]) => new URL(url));
  const filters = {
    shopId,
    size: '100',
    updatedAfter: '2026-04-25T06:50:00Z',
    updatedBefore: checkpoint,
  };
  expect(queries.map((url) => url.pathname)).toEqual([
    '/orders',
    '/orders',
    '/orders/items',
    '/orders/items',
  ]);
  expect(Object.fromEntries(queries[0]?.searchParams ?? [])).toEqual(filters);
  expect(Object.fromEntries(queries[1]?.searchParams ?? [])).toEqual({
    ...filters,
    token: 'next-window-page',
  });
  expect(ports.reserveVendorSlot).toHaveBeenCalledTimes(4);
  expect(ports.attestOrderWindow).toHaveBeenCalledExactlyOnceWith(
    {
      leaseId,
      credentialVersion: '1',
      scope: boundScope,
      priorCursor: '2026-04-25T07:00:00Z',
      updatedAfter: '2026-04-25T06:50:00Z',
      updatedBefore: checkpoint,
      members: [
        {
          orderId: 'jumia-order-1',
          updatedAt: '2026-04-25T08:02:00.000Z',
          listingFingerprint: expect.stringMatching(/^v1:sha256:[a-f0-9]{64}$/),
          totalItems: 1,
          countryCode: 'NG',
        },
        {
          orderId: 'jumia-order-2',
          updatedAt: '2026-04-25T08:02:00.000Z',
          listingFingerprint: expect.stringMatching(/^v1:sha256:[a-f0-9]{64}$/),
          totalItems: 1,
          countryCode: 'GH',
        },
      ],
    },
    expect.any(AbortSignal)
  );
  expect(ports.persistCanonicalOrderAndItems).toHaveBeenCalledTimes(2);
  expect(ports.finish_jumia_order_scheduler_cursor).toHaveBeenCalledTimes(1);
});

it.each([
  { oauthAuthority: undefined },
  { oauthAuthority: { ...oauthAuthority, shopId: otherId } },
  { oauthAuthority: { ...oauthAuthority, credentialVersion: '2' } },
  { oauthAuthority: { ...oauthAuthority, orderCountries: ['NG', 'GH'] } },
  { row: { ...oauthRow, country_code: 'NG' } },
  { row: { ...oauthRow, shop_id: 'oauth' } },
  { row: { ...oauthRow, marketplace_key: 'OAuth' } },
  { row: { ...oauthRow, jumia_authorization_id: row.jumia_authorization_id } },
  { row: { ...oauthRow, orderSyncScope: 'shared' } },
  { row },
])('rejects a malformed or mixed OAuth selection %j before opening credentials', async (patch) => {
  const job = setup();
  job.ports.selectActiveIntegrations.mockResolvedValueOnce([
    { ...issued, ...patch } as typeof issued,
  ]);

  await expect(job.run()).rejects.toThrow('selection unavailable');
  expect(job.ports.loadCredential).not.toHaveBeenCalled();
  expect(job.ports.reserveVendorSlot).not.toHaveBeenCalled();
});

it.each([
  { ...boundScope, oauthAuthority: undefined },
  { ...boundScope, oauthAuthority: { ...oauthAuthority, familyId: otherId } },
  {
    ...boundScope,
    oauthAuthority: { ...oauthAuthority, credentialVersion: '2' },
  },
  {
    ...boundScope,
    oauthAuthority: { ...oauthAuthority, orderCountries: ['NG'] },
  },
  { ...boundScope, shopId: otherId },
  { ...boundScope, countryCode: 'NG' },
])('holds a mismatched loaded family %j before any vendor read effects', async (scope) => {
  const job = familyJob();
  job.ports.loadCredential.mockResolvedValueOnce({
    scope: scope as unknown as JumiaWebOrderCredentialScope,
    version: '1',
    accessToken: 'synthetic-access',
    tokenExpiresAt: Date.now() + 86_400_000,
  });

  await expect(job.run()).resolves.toEqual({ failed: true, stockHeld: 0 });
  expect(job.ports.reserveVendorSlot).not.toHaveBeenCalled();
  expect(job.ports.sendVendorRead).not.toHaveBeenCalled();
  expect(job.ports.attestOrderWindow).not.toHaveBeenCalled();
});

it.each([
  { ...ng, shopIds: [shopId, otherId] },
  { ...gh, country: { ...gh.country, code: 'ZA' } },
])('rejects an out-of-scope listing before attestation (%j)', async (member) => {
  const job = familyJob();
  job.reply(page([member]));

  await expect(job.run()).resolves.toEqual({ failed: true, stockHeld: 0 });
  expect(job.ports.sendVendorRead).toHaveBeenCalledTimes(1);
  expect(job.ports.attestOrderWindow).not.toHaveBeenCalled();
});

it.each([
  'omitted country',
  'wrong country',
  'inherited country',
  'other family',
  'absent authority',
])('holds the window before item reads on a receipt with %s', async (fault) => {
  const job = familyJob();
  job.reply(page());
  job.ports.attestOrderWindow.mockImplementationOnce(async (window) => {
    const receipt = readyWindow(window);
    const authority =
      fault === 'absent authority'
        ? { ...receipt.scope, oauthAuthority: undefined }
        : {
            ...receipt.scope,
            oauthAuthority: { ...oauthAuthority, familyId: otherId },
          };
    if (fault === 'other family' || fault === 'absent authority')
      return { ...receipt, scope: authority };
    if (fault === 'inherited country')
      return {
        ...receipt,
        members: receipt.members.map(({ countryCode, ...member }) =>
          Object.assign(Object.create({ countryCode }), member)
        ),
      };
    return {
      ...receipt,
      members: receipt.members.map((member) => ({
        ...member,
        countryCode: fault === 'wrong country' ? 'GH' : undefined,
      })),
    };
  });

  await expect(job.run()).resolves.toEqual({ failed: true, stockHeld: 0 });
  expect(job.ports.sendVendorRead).toHaveBeenCalledTimes(1);
  expect(job.ports.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
  expect(job.ports.finish_jumia_order_scheduler_cursor).not.toHaveBeenCalled();
});

it.each([
  'other observed country',
  'other shop',
])('holds an item in the %s rather than writing evidence for it', async (fault) => {
  const job = familyJob();
  const pageItems =
    fault === 'other shop'
      ? { ...items(ng), items: [{ ...item, shopId: otherId }] }
      : items(ng, gh.country);
  job.reply(page([ng]), pageItems);

  await expect(job.run()).resolves.toEqual({ failed: true, stockHeld: 0 });
  expect(job.ports.sendVendorRead).toHaveBeenCalledTimes(2);
  expect(job.ports.persistCanonicalOrderAndItems).not.toHaveBeenCalled();
  expect(job.ports.claimOrderNotification).not.toHaveBeenCalled();
  expect(job.ports.finish_jumia_order_scheduler_cursor).not.toHaveBeenCalled();
});

it('uses one pinned value for country membership and item equality', () => {
  const parsed = parseJumiaOAuthOrderScope(oauthAuthority);
  if (!parsed) throw Error('Incorrect synthetic authority');
  let reads = 0;
  const selected = {
    shopIds: [shopId],
    country: {
      get code(): string {
        return reads++ === 0 ? 'GH' : 'NG';
      },
    },
  };
  expect(
    isJumiaOAuthOrderItemInScope(parsed, selected, { ...item, shopId })
  ).toBe(false);
  expect(reads).toBe(1);
});

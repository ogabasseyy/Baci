import { expect, it, vi } from 'vitest';
import { parseJumiaNativeOAuthOrderSelection } from './web-order-native-oauth-selection';
import {
  nativeOAuthSelection,
  selection,
  setup,
} from './web-order-sync.test-helpers';

vi.mock('@/env', () => ({}));
vi.mock('node:timers/promises', () => ({ setTimeout: async () => undefined }));

type Selection = ReturnType<typeof nativeOAuthSelection>;

it.each([
  ['missing window ID', ({ windowId: _windowId, ...receipt }) => receipt],
  ['malformed window ID', (receipt) => ({ ...receipt, windowId: 'oauth' })],
  [
    'sentinel window ID',
    (receipt) => ({
      ...receipt,
      windowId: '00000000-0000-0000-0000-000000000000',
    }),
  ],
  [
    'subsecond prior cursor',
    (receipt) => ({ ...receipt, priorCursor: '2026-04-25T07:00:00.000Z' }),
  ],
  [
    'offset prior cursor',
    (receipt) => ({ ...receipt, priorCursor: '2026-04-25T08:00:00+01:00' }),
  ],
  [
    'unprojected outer scope',
    (receipt) => ({ ...receipt, scope: { shopId: receipt.row.shop_id } }),
  ],
  [
    'unprojected row field',
    (receipt) => ({ ...receipt, row: { ...receipt.row, last_sync_at: null } }),
  ],
  [
    'unprojected config field',
    (receipt) => ({
      ...receipt,
      row: {
        ...receipt.row,
        sync_config: { ...receipt.row.sync_config, extra: true },
      },
    }),
  ],
  [
    'disabled orders config',
    (receipt) => ({
      ...receipt,
      row: { ...receipt.row, sync_config: { orders: false } },
    }),
  ],
  [
    'undefined stock config',
    (receipt) => ({
      ...receipt,
      row: { ...receipt.row, sync_config: { stock: undefined } },
    }),
  ],
  [
    'inherited window ID',
    ({ windowId, ...receipt }) =>
      Object.assign(Object.create({ windowId }), receipt),
  ],
] satisfies [
  string,
  (receipt: Selection) => unknown,
][])('rejects %s before opening credentials for any selection in the batch', async (_name, alter) => {
  const job = setup();
  const validSa = selection();
  job.ports.selectActiveIntegrations.mockResolvedValueOnce([
    {
      ...validSa,
      row: { ...validSa.row, id: '98765432-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      leaseId: '98765432-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    },
    alter(nativeOAuthSelection()) as Selection,
  ]);

  await expect(job.run()).rejects.toThrow('selection unavailable');
  expect(job.ports.loadCredential).not.toHaveBeenCalled();
  expect(job.ports.reserveVendorSlot).not.toHaveBeenCalled();
  expect(job.ports.sendVendorRead).not.toHaveBeenCalled();
});

it('pins the exact SQL receipt with a window independent from its current lease', () => {
  const raw = nativeOAuthSelection();
  const expected = structuredClone(raw);
  const receipt = parseJumiaNativeOAuthOrderSelection(raw);
  if (!receipt) throw new Error('Exact synthetic receipt was rejected');

  raw.row.sync_config.stock = true;
  raw.oauthAuthority.orderCountries.reverse();

  expect(receipt.windowId).not.toBe(receipt.leaseId);
  expect(receipt).toStrictEqual(expected);
  expect(
    [
      receipt,
      receipt.row,
      receipt.row.sync_config,
      receipt.oauthAuthority,
      receipt.oauthAuthority.orderCountries,
    ].every(Object.isFrozen)
  ).toBe(true);
});

it.each([
  {},
  { stock: true },
])('preserves absence of projected orders config: %j', (sync_config) => {
  const raw = nativeOAuthSelection();
  const receipt = parseJumiaNativeOAuthOrderSelection({
    ...raw,
    row: { ...raw.row, sync_config },
  });
  expect(receipt?.row.sync_config).toStrictEqual(sync_config);
});

it('rejects an accessor receipt field without evaluating it', () => {
  const raw = nativeOAuthSelection();
  const readWindowId = vi.fn(() => raw.leaseId);
  Object.defineProperty(raw, 'windowId', {
    enumerable: true,
    get: readWindowId,
  });

  expect(parseJumiaNativeOAuthOrderSelection(raw)).toBeNull();
  expect(readWindowId).not.toHaveBeenCalled();
});

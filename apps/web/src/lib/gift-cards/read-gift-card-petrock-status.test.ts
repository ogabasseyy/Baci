import { expect, it, vi } from 'vitest';
import { createPetrockClient } from '../imei-providers/petrock/petrock-client';
import { readGiftCardPetrockStatus } from './read-gift-card-petrock-status';

it('confirms a scoped legacy rejection with one authenticated GET', async () => {
  const fetchImpl = vi.fn().mockResolvedValue(
    Response.json({
      status: 'success',
      code: 200,
      data: { quantity: 1, status: 'rejected', replay: 'Order Rejected' },
    })
  );
  const client = createPetrockClient({
    baseUrl: 'https://api.petrock.biz',
    token: 'fixture',
    fetchImpl,
  });
  await expect(
    readGiftCardPetrockStatus(client, 'supplier-1')
  ).resolves.toMatchObject({
    ok: true,
    data: { orderUuid: 'supplier-1', status: 'reject' },
  });
  expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
    'https://api.petrock.biz/order?order_uuid=supplier-1',
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer fixture' }),
    })
  );
  expect(fetchImpl.mock.calls[0]?.[1].method).toBeUndefined();
});

it.each([
  [{}, true],
  [{ reference_id: 'different-reference' }, true],
  [{ order_uuid: 'another-order' }, false],
  [{ quantity: 2 }, false],
  [{ replay: 'arbitrary supplier text' }, false],
  [{ date_completed: null }, false],
])('checks the captured PlayStation receipt shape with overrides %j', async (overrides, ok) => {
  const client = createPetrockClient({
    baseUrl: 'https://api.petrock.biz',
    token: 'fixture',
    fetchImpl: vi.fn().mockResolvedValue(
      Response.json({
        status: 'success',
        code: 200,
        data: {
          quantity: 1,
          status: 'success',
          date_completed: '2026-12-12 13:10:50',
          replay: 'FAKE0CODE123\n SN',
          ...overrides,
        },
      })
    ),
  });
  const result = await readGiftCardPetrockStatus(client, 'supplier-1');
  expect(result.ok).toBe(ok);
  if (result.ok && 'reference_id' in overrides) {
    expect(result.data.referenceId).toBe(overrides.reference_id);
  }
  if (ok)
    expect(result).toMatchObject({
      data: { orderUuid: 'supplier-1', legacyPlayStationSuccess: true },
    });
});

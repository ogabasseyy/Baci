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

import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { testBookingHomeAddress } from './booking-home-address.test-support';
import { assertWebBookingHomeAddress } from './require-web-pickup-home';

function fixture(channel: string, method: string | null) {
  const from = vi.fn();
  for (const data of [
    {
      created_channel: channel,
      order_id: 'order',
      merchant_id: 'merchant',
      customer_id: 'customer',
    },
    { delivery_method: method },
  ]) {
    const query = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn().mockResolvedValue({ data }),
    };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    from.mockReturnValueOnce(query);
  }
  return { client: { from } as unknown as SupabaseClient, from };
}

it.each([
  'pickup',
  'pickup_station',
  'airport',
  null,
])('requires an owned web %s order to supply a home address', async (method) => {
  const { client } = fixture('web', method);
  await expect(
    assertWebBookingHomeAddress(client, 'workflow')
  ).rejects.toMatchObject({
    code: 'OXYGEN_ACTION_NOT_DISPATCHED',
  });
});

it('rejects an incomplete home address at the preflight boundary', async () => {
  const { client, from } = fixture('web', 'pickup');
  await expect(
    assertWebBookingHomeAddress(client, 'workflow', {
      ...testBookingHomeAddress,
      street: '',
    })
  ).rejects.toMatchObject({ code: 'OXYGEN_ACTION_NOT_DISPATCHED' });
  expect(from).not.toHaveBeenCalled();
});

it('retains the existing delivery fallback for legacy callers', async () => {
  const { client } = fixture('web', 'door');
  await expect(
    assertWebBookingHomeAddress(client, 'workflow')
  ).resolves.toBeUndefined();
});

it('does not change requests from existing native clients', async () => {
  const { client, from } = fixture('mobile', 'pickup');
  await expect(
    assertWebBookingHomeAddress(client, 'workflow')
  ).resolves.toBeUndefined();
  expect(from).toHaveBeenCalledTimes(1);
});

it('does not need a fulfillment lookup for a confirmed address', async () => {
  const { client, from } = fixture('web', 'pickup');
  await expect(
    assertWebBookingHomeAddress(client, 'workflow', testBookingHomeAddress)
  ).resolves.toBeUndefined();
  expect(from).not.toHaveBeenCalled();
});

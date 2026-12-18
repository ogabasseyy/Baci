import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { testBookingHomeAddress } from './booking-home-address.test-support';
import { assertWebBookingHomeAddress } from './require-web-pickup-home';

function fixture(method: string | null, airportType: string | null = null) {
  const from = vi.fn();
  for (const data of [
    {
      order_id: 'order',
      merchant_id: 'merchant',
      customer_id: 'customer',
    },
    { delivery_method: method, airport_type: airportType },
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
  ['pickup', null],
  ['pickup_station', null],
  ['airport', 'pickup'],
  ['airport', 'delivery'],
  ['airport', null],
  [null, null],
])('requires a home address for %s fulfillment with airport type %s', async (method, airportType) => {
  const { client } = fixture(method, airportType);
  await expect(
    assertWebBookingHomeAddress(client, 'workflow')
  ).rejects.toMatchObject({
    code: 'OXYGEN_ACTION_NOT_DISPATCHED',
  });
});

it('rejects an incomplete home address at the preflight boundary', async () => {
  const { client, from } = fixture('pickup');
  await expect(
    assertWebBookingHomeAddress(client, 'workflow', {
      ...testBookingHomeAddress,
      street: '',
    })
  ).rejects.toMatchObject({ code: 'OXYGEN_ACTION_NOT_DISPATCHED' });
  expect(from).not.toHaveBeenCalled();
});

it('retains the existing delivery fallback for legacy callers', async () => {
  const { client } = fixture('door');
  await expect(
    assertWebBookingHomeAddress(client, 'workflow')
  ).resolves.toBeUndefined();
});

it('does not need a fulfillment lookup for a confirmed address', async () => {
  const { client, from } = fixture('pickup');
  await expect(
    assertWebBookingHomeAddress(client, 'workflow', testBookingHomeAddress)
  ).resolves.toBeUndefined();
  expect(from).not.toHaveBeenCalled();
});

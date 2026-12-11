import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiPatch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api-client', () => ({
  apiPatch: (...args: unknown[]) => apiPatch(...args),
}));

import { updateRegisteredAddress } from './update-registered-address';

describe('updateRegisteredAddress', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sends the normalized registered_address payload to /api/merchant/settings', async () => {
    apiPatch.mockResolvedValueOnce({
      merchant: {
        id: 'merchant-1',
        registered_address: {
          street: '2 Olaide Tomori St',
          city: 'Ikeja',
          state: 'Lagos',
          postal_code: '100271',
          country: 'Nigeria',
        },
      },
    });

    await updateRegisteredAddress('merchant-1', {
      street: '2 Olaide Tomori St',
      city: 'Ikeja',
      state: 'Lagos',
      postal_code: '100271',
      country: 'Nigeria',
    });

    expect(apiPatch).toHaveBeenCalledWith('/api/merchant/settings', {
      merchantId: 'merchant-1',
      registered_address: {
        street: '2 Olaide Tomori St',
        city: 'Ikeja',
        state: 'Lagos',
        postal_code: '100271',
        country: 'Nigeria',
      },
    });
  });

  it('allows clearing the registered address by passing null', async () => {
    apiPatch.mockResolvedValueOnce({
      merchant: { id: 'merchant-1', registered_address: null },
    });

    await updateRegisteredAddress('merchant-1', null);

    expect(apiPatch).toHaveBeenCalledWith('/api/merchant/settings', {
      merchantId: 'merchant-1',
      registered_address: null,
    });
  });
});

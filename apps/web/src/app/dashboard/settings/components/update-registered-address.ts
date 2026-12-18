import type { RegisteredAddress } from '@baci/shared';
import { apiPatch } from '@/lib/api-client';

export interface UpdateRegisteredAddressResponse {
  merchant: {
    id: string;
    registered_address: RegisteredAddress | null;
    [key: string]: unknown;
  };
}

/**
 * Persists a merchant's structured registered address via the dedicated,
 * CSRF-protected `/api/merchant/settings` PATCH route.
 */
export function updateRegisteredAddress(
  merchantId: string,
  registeredAddress: RegisteredAddress | null
): Promise<UpdateRegisteredAddressResponse> {
  return apiPatch<UpdateRegisteredAddressResponse>('/api/merchant/settings', {
    merchantId,
    registered_address: registeredAddress,
  });
}

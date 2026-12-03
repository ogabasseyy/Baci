import { isAdultDateOfBirth } from '@/schemas/date-of-birth';
import { useAuthStore } from '@/stores/auth-store';

/**
 * Synchronous 18+ age-verification snapshot for imperative ad loaders
 * (interstitials) outside React component trees.
 */
export function isCurrentCustomerAgeVerified(): boolean {
  return isAdultDateOfBirth(useAuthStore.getState().customer?.date_of_birth);
}

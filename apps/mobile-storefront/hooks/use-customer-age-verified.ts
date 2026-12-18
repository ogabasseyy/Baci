import { isAdultDateOfBirth } from '@/schemas/date-of-birth';
import { useAuthStore } from '@/stores/auth-store';

/**
 * Reactive 18+ age-verification selector backed by the customer profile DOB.
 */
export function useCustomerAgeVerified(): boolean {
  const dateOfBirth = useAuthStore((state) => state.customer?.date_of_birth);
  return isAdultDateOfBirth(dateOfBirth);
}

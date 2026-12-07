import { expect, it } from '@jest/globals';
import { usePaymentMethodAvailability } from './usePaymentMethodAvailability';

it('keeps the server-enabled checkout methods when device savings is off', () => {
  const availability = usePaymentMethodAvailability({
    enabledMethods: ['paystack', 'korapay', 'credit_direct'],
    methodDisabledReasons: {},
    orderTotal: 198_000,
    selectedMethod: 'credit_direct',
    selectedTab: 'installments',
  });

  expect(availability.availableMethodIds).toEqual([
    'paystack',
    'credit_direct',
  ]);
  expect(availability.filteredMethods).toEqual([
    expect.objectContaining({ id: 'credit_direct' }),
  ]);
  expect(availability.filteredMethods[0].disabled).not.toBe(true);
});

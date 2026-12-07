import { usePaymentMethodAvailability } from './usePaymentMethodAvailability';

describe('usePaymentMethodAvailability', () => {
  it('flags installments unavailable below BNPL minimum', () => {
    const result = usePaymentMethodAvailability({
      enabledMethods: ['credit_direct'],
      methodDisabledReasons: {},
      orderTotal: 5000,
      selectedMethod: 'credit_direct',
      selectedTab: 'installments',
    });

    const creditDirect = result.filteredMethods.find(
      (method) => method.id === 'credit_direct'
    );
    expect(result.isBNPLEligible).toBe(false);
    expect(creditDirect?.disabled).toBe(true);
    expect(creditDirect?.disabledReason).toContain('Minimum order');
  });

  it('keeps Credit Direct enabled when partial wallet credit leaves net payable within bounds', () => {
    const result = usePaymentMethodAvailability({
      enabledMethods: ['credit_direct'],
      methodDisabledReasons: {},
      orderTotal: 100000,
      selectedMethod: 'credit_direct',
      selectedTab: 'installments',
      walletSelection: { amount: 10000, use: true },
    });

    const creditDirect = result.filteredMethods.find(
      (method) => method.id === 'credit_direct'
    );
    expect(result.isBNPLEligible).toBe(true);
    expect(creditDirect?.disabled).toBeUndefined();
    expect(creditDirect?.disabledReason).toBeUndefined();
  });

  it('keeps Credit Direct enabled when partial savings credit leaves net payable within bounds', () => {
    const result = usePaymentMethodAvailability({
      enabledMethods: ['credit_direct'],
      methodDisabledReasons: {},
      orderTotal: 100000,
      savingsSelection: {
        amount: 5000,
        goalId: 'goal-1',
        use: true,
      },
      selectedMethod: 'credit_direct',
      selectedTab: 'installments',
    });

    const creditDirect = result.filteredMethods.find(
      (method) => method.id === 'credit_direct'
    );
    expect(result.isBNPLEligible).toBe(true);
    expect(creditDirect?.disabled).toBeUndefined();
    expect(creditDirect?.disabledReason).toBeUndefined();
  });

  it('disables installment financing when wallet credit covers 100% of the order', () => {
    const result = usePaymentMethodAvailability({
      enabledMethods: ['credit_direct'],
      methodDisabledReasons: {},
      orderTotal: 100000,
      selectedMethod: 'credit_direct',
      selectedTab: 'installments',
      walletSelection: { amount: 100000, use: true },
    });

    const creditDirect = result.filteredMethods.find(
      (method) => method.id === 'credit_direct'
    );
    expect(result.isBNPLEligible).toBe(false);
    expect(creditDirect?.disabled).toBe(true);
    expect(creditDirect?.disabledReason).toBe(
      'No payable balance remains for installment financing'
    );
  });

  it('returns the available method ids across tabs after enabled and hidden filters', () => {
    const result = usePaymentMethodAvailability({
      enabledMethods: ['invoice', 'payforme', 'credit_direct'],
      hiddenMethods: ['payforme'],
      methodDisabledReasons: {},
      orderTotal: 100000,
      selectedMethod: 'invoice',
      selectedTab: 'pay_later',
    });

    expect(result.availableMethodIds).toEqual(['credit_direct', 'invoice']);
  });

  it('respects explicit methodDisabledReasons overrides', () => {
    const result = usePaymentMethodAvailability({
      enabledMethods: ['paystack'],
      methodDisabledReasons: { paystack: 'Temporarily unavailable' },
      orderTotal: 100000,
      selectedMethod: 'paystack',
      selectedTab: 'full',
    });

    const paystack = result.filteredMethods.find(
      (method) => method.id === 'paystack'
    );
    expect(paystack?.disabled).toBe(true);
    expect(paystack?.disabledReason).toBe('Temporarily unavailable');
  });

  it('excludes retired Klump even if present in enabledMethods', () => {
    const result = usePaymentMethodAvailability({
      enabledMethods: ['klump'],
      methodDisabledReasons: {},
      orderTotal: 100_000,
      selectedMethod: 'klump',
      selectedTab: 'installments',
    });

    expect(result.filteredMethods.some((method) => method.id === 'klump')).toBe(
      false
    );
    expect(result.hasBNPLMethods).toBe(false);
  });

  it('caps wallet against residual after savings when both wallet and savings are active', () => {
    const partialResult = usePaymentMethodAvailability({
      enabledMethods: ['credit_direct'],
      methodDisabledReasons: {},
      orderTotal: 100_000,
      savingsSelection: { amount: 40_000, goalId: 'goal-1', use: true },
      selectedMethod: 'credit_direct',
      selectedTab: 'installments',
      walletSelection: { amount: 30_000, use: true },
    });
    expect(partialResult.isBNPLEligible).toBe(true);
    expect(
      partialResult.filteredMethods.find((m) => m.id === 'credit_direct')
        ?.disabled
    ).toBeUndefined();

    const fullyCoveredResult = usePaymentMethodAvailability({
      enabledMethods: ['credit_direct'],
      methodDisabledReasons: {},
      orderTotal: 100_000,
      savingsSelection: { amount: 60_000, goalId: 'goal-1', use: true },
      selectedMethod: 'credit_direct',
      selectedTab: 'installments',
      walletSelection: { amount: 100_000, use: true },
    });
    expect(fullyCoveredResult.isBNPLEligible).toBe(false);
    expect(
      fullyCoveredResult.filteredMethods.find((m) => m.id === 'credit_direct')
        ?.disabledReason
    ).toBe('No payable balance remains for installment financing');
  });
});

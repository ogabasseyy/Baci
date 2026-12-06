import { expect, it, vi } from 'vitest';
import { chargeDueCustomerSavingsGoals } from './customer-savings-auto-debit';
import {
  createAutoDebitSupabase,
  santaDebitTestGoal,
} from './customer-savings-auto-debit.test-utils';
import { isDefinitiveSantaChargeOutcome } from './customer-savings-auto-debit-santa-provider-outcome';
import type { SavingsAutoDebitDatabaseClient } from './customer-savings-auto-debit-types';

const now = new Date('2026-12-25T10:00:00Z');

it.each([
  { code: 'VALIDATION_ERROR', error: 'Missing amount', terminal: true },
  { code: 'CONFIG_ERROR', error: 'Key unavailable', terminal: true },
  { code: 'HTTP_400', error: 'Authorization code is invalid', terminal: true },
  { code: 'HTTP_400', error: 'Invalid Authorization Code', terminal: true },
  { code: 'HTTP_401', error: 'Invalid key', terminal: true },
  {
    code: 'HTTP_403',
    error: 'This restricted key is not permitted to perform this action',
    terminal: true,
  },
  {
    code: 'HTTP_400',
    error: 'Duplicate Transaction Reference',
    terminal: false,
  },
  { code: 'HTTP_400', error: 'API request failed: 400', terminal: false },
  { code: 'HTTP_401', error: 'API request failed: 401', terminal: false },
  { code: 'HTTP_408', error: 'Request timeout', terminal: false },
  { code: 'HTTP_409', error: 'Conflict', terminal: false },
  { code: 'HTTP_429', error: 'Too many requests', terminal: false },
  { code: 'HTTP_503', error: 'Provider unavailable', terminal: false },
  { code: 'NETWORK_ERROR', error: 'Connection closed', terminal: false },
])('handles $code ($error) according to whether rejection is known', async ({
  code,
  error,
  terminal,
}) => {
  const fixture = createAutoDebitSupabase({ goals: [santaDebitTestGoal] });
  const providerResponse = { success: false, error, code } as const;
  expect(isDefinitiveSantaChargeOutcome(providerResponse)).toBe(terminal);
  const chargeAuthorizationFn = vi.fn().mockResolvedValue(providerResponse);
  const creditWalletTopUpFn = vi.fn();
  const result = await chargeDueCustomerSavingsGoals({
    chargeAuthorizationFn,
    creditWalletTopUpFn,
    loadSavedPaymentMethodFn: vi.fn().mockResolvedValue({
      authorization_code: 'AUTH_test',
      provider_customer_email: 'qa@example.invalid',
    }),
    now,
    readExecutionTime: () => now,
    supabase: fixture.supabase as unknown as SavingsAutoDebitDatabaseClient,
  });

  expect(result).toMatchObject({ processed: 0, failed: terminal ? 1 : 0 });
  expect(fixture.transactionUpdate).toHaveBeenCalledTimes(terminal ? 1 : 0);
  expect(fixture.contributionUpdate).toHaveBeenCalledTimes(terminal ? 1 : 0);
  if (terminal) {
    expect(fixture.transactionUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed' })
    );
    expect(fixture.contributionUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed' })
    );
  } else {
    expect(result.results[0]).toMatchObject({
      status: 'skipped',
      reason: 'awaiting_provider_verification',
    });
  }
  expect(chargeAuthorizationFn).toHaveBeenCalledOnce();
  expect(creditWalletTopUpFn).not.toHaveBeenCalled();
});

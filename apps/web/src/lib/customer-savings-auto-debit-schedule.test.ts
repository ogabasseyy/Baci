import { describe, expect, it, vi } from 'vitest';
import {
  getSavingsAutoDebitPeriodKey,
  getSavingsAutoDebitReference,
  hasSantaSavingsDebitExpired,
} from './customer-savings-auto-debit-schedule';

const baseGoal = {
  contribution_amount: '20000',
  contribution_frequency: 'daily' as const,
  current_amount: '0',
  customer_id: 'customer-1',
  id: '11111111-1111-4111-8111-111111111111',
  maturity_date: '2026-06-30',
  merchant_id: 'merchant-1',
  preferred_debit_time: '06:20:00',
  saved_payment_method_id: 'payment-method-1',
  start_date: '2026-05-21',
  target_amount: '800000',
};

describe('customer savings auto-debit schedule helpers', () => {
  it('waits until the Lagos preferred debit time', () => {
    expect(
      getSavingsAutoDebitPeriodKey(
        baseGoal,
        new Date('2026-05-21T04:59:00.000Z')
      )
    ).toBeNull();
    expect(
      getSavingsAutoDebitPeriodKey(
        baseGoal,
        new Date('2026-05-21T05:20:00.000Z')
      )
    ).toBe('2026-05-21');
  });

  it('uses 00:05 at Lagos midnight even with a locale that defaults to h24', async () => {
    class H24DateTimeFormat extends Intl.DateTimeFormat {
      constructor(
        locales?: Intl.LocalesArgument,
        { hour12, ...options }: Intl.DateTimeFormatOptions = {}
      ) {
        // Exercise real Intl formatting under a locale with the h24 default.
        super(
          locales,
          hour12 === false ? { ...options, hourCycle: 'h24' } : options
        );
      }
    }
    vi.resetModules();
    vi.stubGlobal(
      'Intl',
      Object.create(Intl, { DateTimeFormat: { value: H24DateTimeFormat } })
    );
    try {
      const { getLagosParts, getSavingsAutoDebitPeriodKey: periodKey } =
        await import('./customer-savings-auto-debit-schedule');
      const afterMidnight = new Date('2026-12-06T23:05:00.000Z');
      const santaGoal = {
        ...baseGoal,
        metadata: { santaSavingsTargetPercent: 80 },
        start_date: '2026-12-07',
        maturity_date: '2026-12-25',
        preferred_debit_time: '08:00:00',
      };

      expect(getLagosParts(afterMidnight)).toEqual({
        date: '2026-12-07',
        time: '00:05:00',
      });
      expect(periodKey(santaGoal, afterMidnight)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });

  it('stops Santa charges at midnight after the final Lagos campaign day', () => {
    const santaGoal = {
      ...baseGoal,
      metadata: { santaSavingsTargetPercent: 80 },
      start_date: '2026-12-07',
      maturity_date: '2026-12-25',
    };
    expect(
      getSavingsAutoDebitPeriodKey(
        santaGoal,
        new Date('2026-12-25T22:59:59.999Z')
      )
    ).toBe('2026-12-25');
    expect(
      getSavingsAutoDebitPeriodKey(
        santaGoal,
        new Date('2026-12-25T23:00:00.000Z')
      )
    ).toBeNull();
  });

  it.each([
    'infinity',
    '2026-9-01',
    '2026-12-99',
  ])('skips a Santa goal with a noncanonical maturity date %s', (maturityDate) => {
    const goal = { ...baseGoal, maturity_date: maturityDate };
    const now = new Date('2026-12-26T07:20:00.000Z');

    expect(
      getSavingsAutoDebitPeriodKey(
        { ...goal, metadata: { santaSavingsTargetPercent: 80 } },
        now
      )
    ).toBeNull();
    expect(getSavingsAutoDebitPeriodKey(goal, now)).toBe('2026-12-26');
  });

  it('treats a malformed local date as expired for Santa', () => {
    expect(
      hasSantaSavingsDebitExpired(
        { ...baseGoal, metadata: { santaSavingsTargetPercent: 80 } },
        '0000-00-00'
      )
    ).toBe(true);
  });

  it('creates a deterministic Paystack-safe reference', () => {
    expect(getSavingsAutoDebitReference(baseGoal.id, '2026-05-21')).toBe(
      'SVG-111111111111-2026-05-21'
    );
  });

  it('only charges weekly goals on seven-day cycle boundaries', () => {
    const weeklyGoal = {
      ...baseGoal,
      contribution_frequency: 'weekly' as const,
      start_date: '2026-05-21',
    };

    expect(
      getSavingsAutoDebitPeriodKey(
        weeklyGoal,
        new Date('2026-05-27T07:30:00.000Z')
      )
    ).toBeNull();
    expect(
      getSavingsAutoDebitPeriodKey(
        weeklyGoal,
        new Date('2026-05-28T07:30:00.000Z')
      )
    ).toBe('2026-05-28');
  });

  it('only charges monthly goals on their start day of month', () => {
    const monthlyGoal = {
      ...baseGoal,
      contribution_frequency: 'monthly' as const,
      start_date: '2026-05-21',
    };

    expect(
      getSavingsAutoDebitPeriodKey(
        monthlyGoal,
        new Date('2026-06-20T07:30:00.000Z')
      )
    ).toBeNull();
    expect(
      getSavingsAutoDebitPeriodKey(
        monthlyGoal,
        new Date('2026-06-21T07:30:00.000Z')
      )
    ).toBe('2026-06');
  });

  it('charges monthly goals on the last day when the start day does not exist', () => {
    const monthlyGoal = {
      ...baseGoal,
      contribution_frequency: 'monthly' as const,
      start_date: '2026-01-31',
    };

    expect(
      getSavingsAutoDebitPeriodKey(
        monthlyGoal,
        new Date('2026-02-27T07:30:00.000Z')
      )
    ).toBeNull();
    expect(
      getSavingsAutoDebitPeriodKey(
        monthlyGoal,
        new Date('2026-02-28T07:30:00.000Z')
      )
    ).toBe('2026-02');
    expect(
      getSavingsAutoDebitPeriodKey(
        monthlyGoal,
        new Date('2026-04-30T07:30:00.000Z')
      )
    ).toBe('2026-04');
  });
});

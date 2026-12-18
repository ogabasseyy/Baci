import { act, renderHook } from '@testing-library/react-native';
import {
  clearObservedPiggyvestPrimaryCapability,
  NEGATIVE_CAPABILITY_TTL_MS,
  observePiggyvestPrimaryCapability,
  readObservedPiggyvestPrimaryCapability,
} from '@/lib/piggyvest-primary-capability-cache';
import { useSavingsWalletVerification } from './use-savings-wallet-verification';
import { createWalletContentProps } from './wallet-content.test-utils';
import type { WalletContentProps } from './wallet-content-props.types';

jest.mock('@/lib/piggyvest-primary-capability', () => ({
  getPiggyvestPrimaryCapability: () => new Promise(() => undefined),
  usePiggyvestPrimaryCapability: () => true,
}));

const pilot = '6b5cb8a4-5575-456c-b936-8cdfae30db74';
const pending: WalletContentProps = {
  ...createWalletContentProps(),
  merchantId: pilot,
  customerId: 'customer',
  savingsPrimary: true,
  primarySetupRequired: true,
  fundingAccount: null,
  showSavingsProgress: true,
};
it('keeps verification inside the active plan and returns there after wallet refresh', () => {
  const { result, rerender } = renderHook(
    (p: WalletContentProps) => useSavingsWalletVerification(p),
    { initialProps: pending }
  );
  expect(result.current.step).toBeNull();
  act(() => result.current.open?.());
  expect(result.current.step).toBeTruthy();
  rerender({ ...pending, primaryReady: true, primarySetupRequired: false });
  expect(result.current.step).toBeNull();
  expect(result.current.open).toBeUndefined();
});
it.each([
  { merchantId: 'other' },
  { customerId: 'other' },
  { showSavingsProgress: false },
  { activeSavingsGoal: null },
])('drops the verification form on a scope change %j', (change) => {
  const { result, rerender } = renderHook(
    (p: WalletContentProps) => useSavingsWalletVerification(p),
    { initialProps: pending }
  );
  act(() => result.current.open?.());
  rerender({ ...pending, ...change });
  expect(result.current.step).toBeNull();
  rerender(pending);
  expect(result.current.step).toBeNull();
});
it.each([
  { primarySetupRequired: false },
  { savingsPrimary: false },
  { primaryUnreadable: true },
  { primaryReady: true },
  { hasPendingSavingsContribution: true },
  { isAddingSavingsContribution: true },
  {
    fundingAccount: {
      accountName: 'QA',
      accountNumber: '0000000000',
      bankName: 'QA',
      provider: 'piggyvest',
    },
  },
])('does not replace a settled, unknown or in-flight flow %j', (change) => {
  const { result } = renderHook(() =>
    useSavingsWalletVerification({ ...pending, ...change })
  );
  expect(result.current.open).toBeUndefined();
});

it('preserves an open form across a transient read failure without allowing a new setup', () => {
  const { result, rerender } = renderHook(
    (p: WalletContentProps) =>
      useSavingsWalletVerification(p, p.primaryUnreadable === true),
    { initialProps: pending }
  );
  act(() => result.current.open?.());
  const key = result.current.step?.key;
  expect(key).toBeTruthy();
  const offline = {
    ...pending,
    primaryUnreadable: true,
    savingsPrimary: false,
    primarySetupRequired: false,
  };
  rerender(offline);
  expect(result.current.open).toBeUndefined();
  expect(result.current.step?.key).toBe(key);
  rerender(pending);
  expect(result.current.step?.key).toBe(key);
  rerender({ ...offline, customerId: 'another' });
  expect(result.current.step).toBeNull();
  rerender(pending);
  expect(result.current.step).toBeNull();
});

describe('PiggyVest rollback with a cached pending savings wallet', () => {
  afterEach(() => {
    jest.useRealTimers();
    act(() => clearObservedPiggyvestPrimaryCapability());
  });

  it('keeps setup closed after remount with an expired negative until a positive verdict', () => {
    jest.useFakeTimers();
    observePiggyvestPrimaryCapability(pilot, false);
    jest.advanceTimersByTime(NEGATIVE_CAPABILITY_TTL_MS + 1);
    expect(readObservedPiggyvestPrimaryCapability(pilot)).toBeNull();
    const { result } = renderHook(() => useSavingsWalletVerification(pending));
    expect(result.current.open).toBeUndefined();
    expect(result.current.step).toBeNull();

    act(() => observePiggyvestPrimaryCapability(pilot, true));
    act(() => result.current.open?.());
    expect(result.current.step).toBeTruthy();
  });

  it('drops an open form on rollback and never restores its BVN on reactivation', () => {
    observePiggyvestPrimaryCapability(pilot, true);
    const { result } = renderHook(() => useSavingsWalletVerification(pending));
    act(() => result.current.open?.());
    expect(result.current.step).toBeTruthy();

    act(() => observePiggyvestPrimaryCapability(pilot, false));
    expect(result.current.open).toBeUndefined();
    expect(result.current.step).toBeNull();
    act(() => observePiggyvestPrimaryCapability(pilot, true));
    expect(result.current.open).toBeDefined();
    expect(result.current.step).toBeNull();
  });
});

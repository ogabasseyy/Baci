import { act, renderHook } from '@testing-library/react-native';
import { useSavingsWalletVerification } from './use-savings-wallet-verification';
import { createWalletContentProps } from './wallet-content.test-utils';
import type { WalletContentProps } from './wallet-content-props.types';

const pending: WalletContentProps = {
  ...createWalletContentProps(),
  merchantId: 'merchant',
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

import { act, renderHook } from '@testing-library/react-native';
import { setupExistingSavingsGoal } from '@/lib/customer-savings';
import { useStartSavingsPrimarySetup } from './use-start-savings-primary-setup';

jest.mock('@/lib/is-piggyvest-primary-merchant', () => ({
  isPiggyvestPrimaryMerchant: (id?: string) => id === 'pv-merchant',
}));
// The expiry re-probe stays in flight, so an expired verdict stays unknown.
jest.mock('@/lib/piggyvest-primary-capability', () => ({
  getPiggyvestPrimaryCapability: () => new Promise(() => undefined),
  usePiggyvestPrimaryCapability: () => null,
}));
jest.mock('@/lib/customer-savings', () => ({
  setupExistingSavingsGoal: jest.fn(() =>
    Promise.resolve({ status: 'pending' })
  ),
}));

it('defers goal provisioning while the primary account is missing and keeps the interest choice', async () => {
  const { result } = renderHook(() =>
    useStartSavingsPrimarySetup({
      activeMerchantId: 'pv-merchant',
      primaryWallet: false,
      userId: 'u',
      wallet: { balance: 0, loyalty_points: 0, primary_pending: true },
    })
  );
  act(() => result.current.setInterestChoice(false));
  expect(result.current.needsWalletSetup).toBe(true);
  expect(result.current.formInterestChoice).toBe(false);
  expect(result.current.startGoalWalletSetup).toBeDefined();
  expect(result.current.allowAutoDebit).toBe(false);
  await result.current.startGoalWalletSetup?.('goal');
  expect(setupExistingSavingsGoal).not.toHaveBeenCalled();
});

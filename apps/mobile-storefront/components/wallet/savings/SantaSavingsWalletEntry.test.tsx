import { expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useSantaSavings } from '@/lib/santa-savings';
import { SantaSavingsWalletEntry } from './SantaSavingsWalletEntry';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/lib/santa-savings', () => ({
  SANTA_DATES: '7–25 December 2026',
  useSantaSavings: jest.fn(),
}));

function showCampaign(
  campaign: Partial<ReturnType<typeof useSantaSavings>['campaign']>
) {
  jest.mocked(useSantaSavings).mockReturnValue({
    campaign: campaign as ReturnType<typeof useSantaSavings>['campaign'],
    isAuthInitialized: true,
    merchantId: null,
    merchantSlug: 'ogabassey',
    queryKey: ['santa-savings', null, 'ogabassey', 'user-1'],
    userId: 'user-1',
  });
}

it.each([
  'disabled',
  'closed',
] as const)('hides a %s campaign for shoppers with no plan', (phase) => {
  showCampaign({
    data: { phase, plan: null, autoDebitEnabled: false },
    isError: true,
  });
  render(<SantaSavingsWalletEntry />);
  expect(
    screen.queryByRole('button', { name: 'Santa Savings Challenge' })
  ).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Retry Santa Savings Challenge' })
  ).toBeNull();
});

it('lets the shopper retry the first campaign request if it fails', () => {
  const refetch =
    jest.fn<ReturnType<typeof useSantaSavings>['campaign']['refetch']>();
  showCampaign({ data: undefined, isError: true, refetch });

  render(<SantaSavingsWalletEntry />);
  expect(screen.getByText('Could not load the challenge.')).toBeTruthy();
  fireEvent.press(
    screen.getByRole('button', { name: 'Retry Santa Savings Challenge' })
  );

  expect(refetch).toHaveBeenCalledTimes(1);
});

it('opens the campaign from Wallet while enrollment is upcoming', () => {
  showCampaign({
    data: { phase: 'upcoming', plan: null, autoDebitEnabled: false },
  });
  render(<SantaSavingsWalletEntry />);
  fireEvent.press(
    screen.getByRole('button', { name: 'Santa Savings Challenge' })
  );
  expect(mockPush).toHaveBeenCalledWith('/wallet/savings/santa');
});

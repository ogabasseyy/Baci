import { expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useAppActive } from '@/components/storefront/use-app-active';
import { useSantaSavings } from '@/lib/santa-savings';
import { SantaSavingsWalletEntry } from './SantaSavingsWalletEntry';

const mockPush = jest.fn();
const mockUseIsFocused = jest.fn(() => true);
jest.mock('expo-router', () => ({
  useIsFocused: () => mockUseIsFocused(),
  useRouter: () => ({ push: mockPush }),
}));
jest.mock('@/components/storefront/use-app-active', () => ({
  useAppActive: jest.fn(() => true),
}));
jest.mock('@/lib/santa-savings', () => ({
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

it('only watches the campaign when Wallet is focused and the app is active', () => {
  showCampaign({
    data: { phase: 'upcoming', plan: null, autoDebitEnabled: false },
  });
  const view = render(<SantaSavingsWalletEntry />);
  expect(useSantaSavings).toHaveBeenLastCalledWith('wallet', true);

  mockUseIsFocused.mockReturnValueOnce(false);
  view.rerender(<SantaSavingsWalletEntry />);
  expect(useSantaSavings).toHaveBeenLastCalledWith('wallet', false);

  jest.mocked(useAppActive).mockReturnValueOnce(false);
  view.rerender(<SantaSavingsWalletEntry />);
  expect(useSantaSavings).toHaveBeenLastCalledWith('wallet', false);

  view.rerender(<SantaSavingsWalletEntry />);
  expect(useSantaSavings).toHaveBeenLastCalledWith('wallet', true);
});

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

it.each([
  'open',
  'closed',
] as const)('offers retry after a failed refresh instead of showing the cached %s entry', (phase) => {
  const data = {
    phase,
    autoDebitEnabled: false,
    plan:
      phase === 'open'
        ? null
        : {
            goalId: 'santa-goal',
            device: 'Test device',
            devicePrice: 100,
            targetPercent: 80,
            saved: 0,
            target: 80,
            canWrite: false,
            requiresGoodDeed: true,
            decision: null,
            verifiedAmount: null,
          },
  };
  const refetch =
    jest.fn<ReturnType<typeof useSantaSavings>['campaign']['refetch']>();
  showCampaign({ data });
  const view = render(<SantaSavingsWalletEntry />);
  expect(
    screen.getByRole('button', { name: 'Santa Savings Challenge' })
  ).toBeOnTheScreen();

  showCampaign({ data, isError: true, refetch });
  view.rerender(<SantaSavingsWalletEntry />);
  expect(
    screen.queryByRole('button', { name: 'Santa Savings Challenge' })
  ).toBeNull();
  fireEvent.press(
    screen.getByRole('button', { name: 'Retry Santa Savings Challenge' })
  );
  expect(refetch).toHaveBeenCalledTimes(1);

  showCampaign({ data, isError: true, isFetching: true, refetch });
  view.rerender(<SantaSavingsWalletEntry />);
  expect(
    screen.getByRole('button', { name: 'Retry Santa Savings Challenge' })
  ).toBeDisabled();

  showCampaign({ data, isError: false });
  view.rerender(<SantaSavingsWalletEntry />);
  expect(
    screen.getByRole('button', { name: 'Santa Savings Challenge' })
  ).toBeOnTheScreen();
});

it('opens the campaign from Wallet while enrollment is upcoming', () => {
  showCampaign({
    data: {
      phase: 'upcoming',
      plan: null,
      autoDebitEnabled: false,
      opensOn: '2026-12-24',
      deadline: '2027-01-02',
    },
  });
  render(<SantaSavingsWalletEntry />);
  expect(screen.getByText('24 December 2026–2 January 2027')).toBeOnTheScreen();
  fireEvent.press(
    screen.getByRole('button', { name: 'Santa Savings Challenge' })
  );
  expect(mockPush).toHaveBeenCalledWith('/wallet/savings/santa');
});

it('keeps the Wallet entry without inventing a schedule for an older response', () => {
  showCampaign({
    data: { phase: 'upcoming', plan: null, autoDebitEnabled: false },
  });
  render(<SantaSavingsWalletEntry />);
  expect(
    screen.getByRole('button', { name: 'Santa Savings Challenge' })
  ).toBeOnTheScreen();
  expect(screen.queryByText('7–25 December 2026')).toBeNull();
});

it('shows the exact upcoming Lagos time from the server', () => {
  showCampaign({
    data: {
      phase: 'upcoming',
      plan: null,
      autoDebitEnabled: false,
      opensAt: '2026-12-07T11:00:00Z',
      opensOn: '2026-12-07',
      deadline: '2026-12-25',
      closesAt: '2026-12-25T11:00:00Z',
    },
  });
  render(<SantaSavingsWalletEntry />);
  expect(
    screen.getByText('Opens 7 December 2026 at 12:00 PM Lagos time')
  ).toBeOnTheScreen();
});

it.each([
  ['2026-12-25T23:00:00+00:00', '7–25 December 2026'],
  [
    '2026-12-25T11:00:00+00:00',
    'Closes 25 December 2026 at 12:00 PM Lagos time',
  ],
])('shows the actual cutoff on the Wallet card for %s', (closesAt, label) => {
  showCampaign({
    data: {
      phase: 'open',
      plan: null,
      autoDebitEnabled: false,
      opensOn: '2026-12-07',
      deadline: '2026-12-25',
      closesAt,
    },
  });
  render(<SantaSavingsWalletEntry />);
  expect(screen.getByText(label)).toBeOnTheScreen();
});

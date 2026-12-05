import { expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useSantaSavings } from '@/lib/santa-savings';
import { SantaSavingsScreen } from './SantaSavingsScreen';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('@/components/ui/AppKeyboardAwareScrollView', () => ({
  __esModule: true,
  default: ({ children }: { children: import('react').ReactNode }) => children,
}));
jest.mock('./SantaSavingsLetter', () => ({ SantaSavingsLetter: () => null }));
jest.mock('@/lib/santa-savings', () => ({ useSantaSavings: jest.fn() }));

type CampaignQuery = ReturnType<typeof useSantaSavings>['campaign'];

function mockEntry({
  data,
  isAuthInitialized = true,
  isError,
  refetch,
  userId,
}: {
  data?: CampaignQuery['data'];
  isAuthInitialized?: boolean;
  isError?: boolean;
  refetch?: CampaignQuery['refetch'];
  userId?: string;
}) {
  jest.mocked(useSantaSavings).mockReturnValue({
    campaign: { data, isError, refetch },
    isAuthInitialized,
    userId,
    merchantSlug: 'ogabassey',
  } as ReturnType<typeof useSantaSavings>);
}

it('lets a signed-out shopper return to Santa after login from a cold link', () => {
  mockEntry({});
  render(<SantaSavingsScreen />);

  expect(screen.getByText('Sign in to join the challenge.')).toBeOnTheScreen();
  fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
  expect(mockPush).toHaveBeenLastCalledWith({
    pathname: '/auth/login',
    params: { returnTo: '/wallet/savings/santa' },
  });
});

it('waits for auth to restore before asking the shopper to sign in', () => {
  mockEntry({ isAuthInitialized: false });
  render(<SantaSavingsScreen />);

  expect(screen.getByText('Loading the challenge…')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
});

it('hides cached campaign actions when the customer signs out', () => {
  const data = { phase: 'open', plan: null, autoDebitEnabled: false } as const;
  mockEntry({ data, userId: 'qa-shopper' });
  const view = render(<SantaSavingsScreen />);
  expect(
    screen.getByRole('button', { name: 'Choose your device' })
  ).toBeOnTheScreen();

  mockEntry({ data });
  view.rerender(<SantaSavingsScreen />);

  expect(screen.getByRole('button', { name: 'Sign in' })).toBeOnTheScreen();
  expect(
    screen.queryByRole('button', { name: 'Choose your device' })
  ).toBeNull();
});

it('requires a successful refresh before enrolling from a cached open campaign', () => {
  const data = { phase: 'open', plan: null, autoDebitEnabled: false } as const;
  const userId = 'qa-shopper';
  const refetch = jest.fn<CampaignQuery['refetch']>();
  mockEntry({ data, userId });
  const view = render(<SantaSavingsScreen />);
  expect(
    screen.getByRole('button', { name: 'Choose your device' })
  ).toBeOnTheScreen();

  mockEntry({ data, userId, isError: true, refetch });
  view.rerender(<SantaSavingsScreen />);
  expect(
    screen.queryByRole('button', { name: 'Choose your device' })
  ).toBeNull();
  expect(
    screen.queryByRole('button', { name: '80% savings target' })
  ).toBeNull();
  expect(
    screen.getByText('Could not load the challenge. Try again.')
  ).toBeOnTheScreen();
  fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
  expect(refetch).toHaveBeenCalledTimes(1);

  mockEntry({ data, userId });
  view.rerender(<SantaSavingsScreen />);
  expect(
    screen.getByRole('button', { name: 'Choose your device' })
  ).toBeOnTheScreen();
});

it.each([
  [
    '2026-12-07T11:00:00+00:00',
    'The challenge opens on 7 December 2026 at 12:00 PM Lagos time.',
  ],
  [
    '2026-12-06T23:00:00Z',
    'The challenge opens on 7 December 2026, Lagos time.',
  ],
])('preserves the schedule and shows the Lagos opening for %s', (opensAt, copy) => {
  mockEntry({
    userId: 'qa-shopper',
    data: {
      phase: 'upcoming',
      plan: null,
      autoDebitEnabled: false,
      opensAt,
      opensOn: '2026-12-07',
      deadline: '2026-12-25',
    },
  });
  render(<SantaSavingsScreen />);

  expect(screen.getByText('7–25 December 2026')).toBeOnTheScreen();
  expect(screen.getByText(copy)).toBeOnTheScreen();
  expect(
    screen.queryByRole('button', { name: 'Choose your device' })
  ).toBeNull();
});

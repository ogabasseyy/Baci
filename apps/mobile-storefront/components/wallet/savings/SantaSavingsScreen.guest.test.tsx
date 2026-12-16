import { fireEvent, render, screen } from '@testing-library/react-native';
import { useSantaSavings } from '@/lib/santa-savings';
import { useUIStore } from '@/stores/ui-store';
import { SantaSavingsScreen } from './SantaSavingsScreen';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('@/components/ui/AppKeyboardAwareScrollView', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('./SantaSavingsLetter', () => ({ SantaSavingsLetter: () => null }));
jest.mock('@/lib/santa-savings', () => ({ useSantaSavings: jest.fn() }));

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-05T09:00:00Z'));
  useUIStore.setState(useUIStore.getInitialState());
  jest.mocked(useSantaSavings).mockReturnValue({
    campaign: {},
    isAuthInitialized: true,
    merchantSlug: 'ogabassey',
  } as ReturnType<typeof useSantaSavings>);
});

afterEach(() => jest.useRealTimers());

it('shows Savings information to a guest and preserves the exact login return', () => {
  render(<SantaSavingsScreen />);

  expect(screen.getByText(/7–25 December 2026/)).toBeTruthy();
  expect(screen.getByText(/save toward a device/i)).toBeTruthy();
  expect(screen.getByText(/70% to 100%/i)).toBeTruthy();
  expect(screen.getByText(/95% of the device price/i)).toBeTruthy();
  expect(screen.getByText(/good deed/i)).toBeTruthy();
  expect(screen.getByText(/bank account/i)).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Ask a question' }));
  expect(useUIStore.getState()).toMatchObject({
    chatMode: 'savings-question',
    isChatOpen: true,
  });
  fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
  expect(mockPush).toHaveBeenLastCalledWith({
    pathname: '/auth/login',
    params: { returnTo: '/wallet/savings/santa' },
  });
});

it('shows enrollment has ended on a saved guest link and keeps sign-in open', () => {
  jest.setSystemTime(new Date('2026-12-25T23:00:00Z'));
  render(<SantaSavingsScreen />);

  expect(screen.getByText(/challenge has ended/i)).toBeTruthy();
  expect(screen.queryByText(/check availability and join/i)).toBeNull();
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Ask a question' })).toBeTruthy();
});

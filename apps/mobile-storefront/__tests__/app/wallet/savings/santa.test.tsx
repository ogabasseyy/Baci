import { expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import WalletSantaSavingsRoute from '@/app/wallet/savings/santa';

const mockOpened = jest.fn();
const mockAttribution = {
  utm_source: 'ogabassey',
  utm_medium: 'email',
  utm_campaign: 'santa_2026',
  utm_content: '1a_17de8cd1',
  cta: 'top',
};
jest.mock('@/services/analytics-core', () => ({
  trackEvent: (...args: unknown[]) => mockOpened(...args),
}));
const mockSetScreenOptions = jest.fn();
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ ...mockAttribution, token: 'not-forwarded' }),
  Stack: {
    Screen: (props: unknown) => {
      mockSetScreenOptions(props);
      return null;
    },
  },
}));
jest.mock('@/components/storefront/StorefrontScreenShell', () => ({
  StorefrontScreenShell: ({
    children,
  }: {
    children: import('react').ReactNode;
  }) => children,
}));
jest.mock('@/components/wallet/savings/SantaSavingsScreen', () => {
  const { Text } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return { SantaSavingsScreen: () => <Text>Campaign content</Text> };
});

it('renders the Santa screen with the campaign title in the Wallet stack', () => {
  const { rerender } = render(<WalletSantaSavingsRoute />);
  rerender(<WalletSantaSavingsRoute />);
  expect(mockOpened).toHaveBeenCalledTimes(1);
  expect(mockOpened).toHaveBeenCalledWith(
    'santa_campaign_opened',
    mockAttribution,
    { flush: true }
  );
  expect(screen.getByText('Campaign content')).toBeTruthy();
  expect(mockSetScreenOptions).toHaveBeenCalledWith({
    options: { title: 'Santa Savings Challenge' },
  });
});

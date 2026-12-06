import { expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import WalletSantaSavingsRoute from '@/app/wallet/savings/santa';

const mockSetScreenOptions = jest.fn();
jest.mock('expo-router', () => ({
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
  render(<WalletSantaSavingsRoute />);
  expect(screen.getByText('Campaign content')).toBeTruthy();
  expect(mockSetScreenOptions).toHaveBeenCalledWith({
    options: { title: 'Santa Savings Challenge' },
  });
});

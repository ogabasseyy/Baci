import { expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import WalletStartSavingsRoute from '@/app/wallet/savings/start';

let mockSantaTarget: string | string[] | undefined;
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ santaTarget: mockSantaTarget }),
}));
jest.mock('@/components/storefront/StorefrontScreenShell', () => ({
  StorefrontScreenShell: ({
    children,
  }: {
    children: import('react').ReactNode;
  }) => children,
}));
jest.mock('@/components/wallet/savings/StartSavingsScreen', () => {
  const { Text } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return { StartSavingsScreen: () => <Text>Regular savings</Text> };
});
jest.mock('@/components/wallet/savings/SantaSavingsPlanSetup', () => {
  const { Text } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    SantaSavingsPlanSetup: ({ target }: { target: string | null }) => (
      <Text>{`Santa target: ${target || 'invalid'}`}</Text>
    ),
  };
});

it.each([
  { input: undefined, label: 'Regular savings' },
  { input: [], label: 'Regular savings' },
  { input: '', label: 'Regular savings' },
  { input: '  ', label: 'Regular savings' },
  { input: ['', '  '], label: 'Regular savings' },
  { input: '80', label: 'Santa target: 80' },
  { input: ' 80 ', label: 'Santa target: 80' },
  { input: '15', label: 'Santa target: 15' },
  { input: ['80', '80'], label: 'Santa target: 80' },
  { input: ['', ' 80 ', '80', ' '], label: 'Santa target: 80' },
  { input: ['80', '95'], label: 'Santa target: invalid' },
  { input: ['80', 'wrong', ' '], label: 'Santa target: invalid' },
])('opens $label for $input', ({ input, label }) => {
  mockSantaTarget = input;
  render(<WalletStartSavingsRoute />);
  expect(
    screen.getByText(label, { normalizer: (text) => text })
  ).toBeOnTheScreen();
});

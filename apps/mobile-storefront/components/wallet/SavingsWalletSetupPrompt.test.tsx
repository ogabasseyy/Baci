import { fireEvent, render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { SavingsWalletSetupPrompt } from './SavingsWalletSetupPrompt';

it('asks for wallet setup before the first transfer', () => {
  const onSetup = jest.fn();
  render(<SavingsWalletSetupPrompt colors={Colors.light} onSetup={onSetup} />);
  expect(screen.getByText(/verify your wallet/i)).toBeOnTheScreen();
  fireEvent.press(
    screen.getByRole('button', { name: 'Set up my savings wallet' })
  );
  expect(onSetup).toHaveBeenCalledTimes(1);
});

import { fireEvent, render, screen } from '@testing-library/react-native';
import { ChatHeader } from './ChatHeader';

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => 'light',
}));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('@react-native-vector-icons/ionicons', () => 'Ionicons');
const header = {
  showSanta: true,
  santaMode: false,
  santaAccent: '#611e33',
  onClose: jest.fn(),
};
it('lets shoppers dismiss the invitation and still open the writer with the envelope', () => {
  const onWriteLetter = jest.fn();
  render(<ChatHeader {...header} onWriteLetter={onWriteLetter} />);
  expect(screen.getByText('Write a letter to Santa')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Dismiss letter invitation'));
  expect(screen.queryByText('Write a letter to Santa')).toBeNull();
  expect(onWriteLetter).not.toHaveBeenCalled();
  expect(header.onClose).not.toHaveBeenCalled();
  fireEvent.press(
    screen.getByRole('button', { name: 'Write a letter to Santa' })
  );
  expect(onWriteLetter).toHaveBeenCalledTimes(1);
});
it('opens the writer only when the banner is pressed', () => {
  const onWriteLetter = jest.fn();
  render(<ChatHeader {...header} onWriteLetter={onWriteLetter} />);
  expect(onWriteLetter).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText('Write a letter to Santa'));
  expect(onWriteLetter).toHaveBeenCalledTimes(1);
});
it('omits the invitation in regular off-season chat and in the writer', () => {
  const { rerender } = render(<ChatHeader {...header} showSanta={false} />);
  expect(screen.queryByText('Write a letter to Santa')).toBeNull();
  rerender(<ChatHeader {...header} santaMode />);
  expect(screen.queryByText('Write a letter to Santa')).toBeNull();
});

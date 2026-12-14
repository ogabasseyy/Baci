import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { trackEvent } from '@/services/analytics-core';
import { SantaLetterComposer } from './SantaLetterComposer';

jest.mock('@/services/analytics-core', () => ({
  trackEvent: jest.fn(),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const props = {
  draftKey: 'santa.2026.guest',
  canSend: false,
  onQuestion: jest.fn(),
  onSend: jest.fn(),
  onSavings: jest.fn(),
};
const sample = 'Dear Santa, I need a laptop for my classes.';
const field = () => screen.getByLabelText('Your letter to Santa');
const press = (name: string) =>
  fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
  jest.mocked(SecureStore.setItemAsync).mockResolvedValue(undefined);
  jest.mocked(SecureStore.deleteItemAsync).mockResolvedValue(undefined);
});

it('helps a guest write a letter, with optional savings and a separate enquiry', async () => {
  render(<SantaLetterComposer {...props} />);
  await waitFor(() => expect(field()).toBeEnabled());
  expect(screen.getByText(/savings challenge is optional/i)).toBeTruthy();
  press('How to write a letter to Santa');
  expect(screen.getByText(/Dear Santa, I/i)).toBeTruthy();
  expect(screen.getByText(/budget/i)).toBeTruthy();
  press('Back to chat');
  expect(props.onQuestion).toHaveBeenCalledTimes(1);
  press('Explore the Savings Challenge');
  expect(props.onSavings).toHaveBeenCalledTimes(1);
  expect(props.onSend).not.toHaveBeenCalled();
});

it('saves locally before opening and waits for an explicit send after midnight', async () => {
  const { rerender } = render(<SantaLetterComposer {...props} />);
  await waitFor(() => expect(field()).toBeEnabled());
  expect(screen.queryByText('Send to Santa')).toBeNull();
  fireEvent.changeText(field(), sample);
  press('Save draft');
  await screen.findByText(/Draft saved/);
  expect(trackEvent).toHaveBeenCalledWith(
    'santa_letter_draft_saved',
    { surface: 'chat' },
    { flush: true }
  );
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith(props.draftKey, sample);
  rerender(<SantaLetterComposer {...props} canSend />);
  expect(props.onSend).not.toHaveBeenCalled();
  press('Send to Santa');
  expect(props.onSend).toHaveBeenCalledWith(sample);
  expect(props.onSavings).not.toHaveBeenCalled();
});

it('restores and removes a saved letter without sending it', async () => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(sample);
  render(<SantaLetterComposer {...props} canSend onSavings={undefined} />);
  await screen.findByDisplayValue(sample);
  expect(screen.queryByText('Explore the Savings Challenge')).toBeNull();
  press('Delete draft');
  await waitFor(() => expect(field()).toHaveProp('value', ''));
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(props.draftKey);
  fireEvent.changeText(field(), '  ');
  expect(screen.getByText('Send to Santa')).toBeDisabled();
  expect(props.onSend).not.toHaveBeenCalled();
});

it('keeps the letter editable when storage fails', async () => {
  jest.mocked(SecureStore.setItemAsync).mockRejectedValue(new Error('disk'));
  render(<SantaLetterComposer {...props} />);
  await waitFor(() => expect(field()).toBeEnabled());
  fireEvent.changeText(field(), sample);
  press('Save draft');
  await screen.findByText(/couldn’t save/i);
  expect(trackEvent).not.toHaveBeenCalled();
  expect(field()).toHaveProp('value', sample);
  expect(props.onSend).not.toHaveBeenCalled();
});

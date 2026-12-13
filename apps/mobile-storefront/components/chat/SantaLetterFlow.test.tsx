import { SANTA_WISH_OFFER_MEDIA_TYPE } from '@baci/shared/lib/santa-wish-offer';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import type { ReactNode } from 'react';
import { useUIStore } from '@/stores/ui-store';
import { ChatConversation } from './ChatConversation';
import { SANTA_MERCHANT_SLUG_HEADER } from './constants';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
jest.mock('expo/fetch', () => ({
  fetch: (...args: Parameters<typeof fetch>) => global.fetch(...args),
}));
jest.mock('./santa-cart', () => ({ fulfilSantaCartActions: jest.fn() }));
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success' },
}));
jest.mock('./ChatModal', () => ({
  ChatModal: ({
    children,
    composerAccessory,
  }: {
    children?: ReactNode;
    composerAccessory?: ReactNode;
  }) => children ?? composerAccessory ?? null,
}));

const originalFetch = global.fetch;
const draft = 'Dear Santa, please help me buy a phone.';
const draftKey = 'santa.2026.guest';
const props = {
  visible: true,
  hidden: false,
  santaMode: true,
  onClose: jest.fn(),
  letter: { draftKey, canSend: true, onQuestion: jest.fn() },
};

beforeEach(() => {
  useUIStore.setState(useUIStore.getInitialState());
  useUIStore.getState().openChat(undefined, 'wish');
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(draft);
  jest.mocked(SecureStore.deleteItemAsync).mockResolvedValue(undefined);
});
afterEach(() => {
  global.fetch = originalFetch;
  jest.clearAllMocks();
});

it('submits a guest letter only to public Santa chat and clears the draft on reply', async () => {
  const request = jest.fn().mockResolvedValue({
    ok: true,
    headers: new Headers({
      [SANTA_MERCHANT_SLUG_HEADER]: 'ogabassey',
      'content-type': SANTA_WISH_OFFER_MEDIA_TYPE,
    }),
    text: async () => JSON.stringify({ reply: 'Ho ho ho!', offers: [] }),
  });
  global.fetch = request;
  render(<ChatConversation {...props} />);
  await screen.findByDisplayValue(draft);
  expect(request).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText('Send to Santa'));
  await waitFor(() =>
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(draftKey)
  );
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0]).toMatch(/\/api\/chat\/santa$/);
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    messages: [{ role: 'user', content: draft }],
  });
  fireEvent.press(screen.getByText('Back to chat'));
  expect(props.letter.onQuestion).toHaveBeenCalled();
});

it('does not delete a draft if the server says wishes are closed', async () => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: false,
    status: 409,
    json: async () => ({
      code: 'SANTA_WISHES_NOT_OPEN',
      message: 'Santa is taking a break. You can still ask us a question.',
    }),
  });
  render(<ChatConversation {...props} />);
  await screen.findByDisplayValue(draft);
  await act(async () => fireEvent.press(screen.getByText('Send to Santa')));
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  expect(screen.getByText(/Santa is taking a break/)).toBeTruthy();
  const field = await screen.findByDisplayValue(draft);
  const edited = 'Dear Santa, I would like a laptop instead.';
  fireEvent.changeText(field, edited);
  await act(async () => fireEvent.press(screen.getByText('Send to Santa')));
  const requests = jest.mocked(global.fetch).mock.calls;
  expect(requests).toHaveLength(2);
  expect(JSON.parse(String(requests[1][1]?.body))).toEqual({
    messages: [{ role: 'user', content: edited }],
  });
  await screen.findByDisplayValue(edited);
});

it('restores an unsaved letter after a shopper goes back to chat without submitting it', async () => {
  global.fetch = jest.fn();
  const { rerender } = render(<ChatConversation {...props} />);
  const field = await screen.findByDisplayValue(draft);
  fireEvent.changeText(field, 'Dear Santa, my next phone');
  rerender(
    <ChatConversation {...props} letter={undefined} santaMode={false} />
  );
  expect(screen.queryByLabelText('Your letter to Santa')).toBeNull();
  rerender(<ChatConversation {...props} />);
  await waitFor(() =>
    expect(screen.getByLabelText('Your letter to Santa')).toBeEnabled()
  );
  expect(screen.getByLabelText('Your letter to Santa')).toHaveProp(
    'value',
    'Dear Santa, my next phone'
  );
  expect(global.fetch).not.toHaveBeenCalled();
});

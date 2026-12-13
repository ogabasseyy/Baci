import { storefrontAgentUiContract } from '@baci/shared/contracts/storefront-agent-ui';
import { SANTA_WISH_OFFER_MEDIA_TYPE } from '@baci/shared/lib/santa-wish-offer';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { useUIStore } from '@/stores/ui-store';
import { ChatConversation } from './ChatConversation';
import { SANTA_MERCHANT_SLUG_HEADER } from './constants';
import type { ChatMessage } from './types';

jest.mock('@shopify/flash-list', () => ({
  FlashList: ({
    data,
    renderItem,
  }: {
    data: ChatMessage[];
    renderItem: (info: { item: ChatMessage }) => ReactNode;
  }) => {
    const { View } = jest.requireActual('react-native');
    return (
      <View>
        {data.map((item) => (
          <View key={item.id}>{renderItem({ item })}</View>
        ))}
      </View>
    );
  },
}));
jest.mock('./ChatProductCards', () => ({ ChatProductCards: () => null }));
jest.mock('./santa-cart', () => ({ fulfilSantaCartActions: jest.fn() }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn().mockResolvedValue(null),
  deleteItemAsync: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('expo/fetch', () => ({
  fetch: (...args: Parameters<typeof fetch>) => global.fetch(...args),
}));
jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => 'dark',
}));
jest.mock('@/components/storefront/PatternedBackground', () => ({
  PatternedBackground: () => null,
}));
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  NotificationFeedbackType: { Success: 'success' },
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: { children: ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }),
}));
const originalFetch = global.fetch;
beforeEach(() => {
  useUIStore.setState(useUIStore.getInitialState());
  useUIStore.getState().openChat();
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    headers: new Headers({ [SANTA_MERCHANT_SLUG_HEADER]: 'ogabassey' }),
    text: async () => 'Shopping reply',
  });
});
afterEach(() => {
  global.fetch = originalFetch;
});
function Demo({
  eligible = true,
  canSend = false,
}: {
  eligible?: boolean;
  canSend?: boolean;
}) {
  const [writing, write] = useState(false);
  return (
    <ChatConversation
      festive={eligible}
      visible
      hidden={false}
      santaMode={writing}
      onClose={jest.fn()}
      letter={
        eligible
          ? {
              draftKey: 'santa.2026.guest',
              canSend,
              onQuestion: () => write(false),
            }
          : undefined
      }
      onWriteLetter={eligible && !writing ? () => write(true) : undefined}
    />
  );
}
async function ask(text: string) {
  fireEvent.changeText(screen.getByLabelText('Chat message input'), text);
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  });
}
function reply(text: string, action = true, version = 1) {
  jest.mocked(global.fetch).mockResolvedValueOnce(
    new Response(JSON.stringify({ text, version, events: [] }), {
      headers: {
        [SANTA_MERCHANT_SLUG_HEADER]: 'ogabassey',
        'content-type': storefrontAgentUiContract.mediaType,
        ...(action
          ? {
              [storefrontAgentUiContract.actionHeader]:
                storefrontAgentUiContract.writeSantaLetter,
            }
          : {}),
      },
    })
  );
}
it('uses Ekaette for Pidgin and preserves a follow-up after returning from the writer', async () => {
  render(<Demo />);
  fireEvent.press(screen.getByLabelText('Dismiss letter invitation'));
  reply('You fit start with Dear Santa.');
  const question = 'Abeg, how person fit join this Santa thing?';
  await ask(question);
  expect(screen.getByText(/Dear Santa/)).toBeTruthy();
  expect(screen.queryByText('Write a letter to Santa')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Write my letter' }));
  await waitFor(() =>
    expect(screen.getByLabelText('Your letter to Santa')).toBeEnabled()
  );
  expect(screen.getByText('Save draft')).toBeTruthy();
  fireEvent.press(screen.getByText('Back to chat'));
  reply('You no need to save first.');
  await ask('Even if I never start?');
  expect(screen.getByText(/no need/)).toBeTruthy();
  const calls = jest.mocked(global.fetch).mock.calls;
  expect(calls).toHaveLength(2);
  expect(calls[0][0]).toMatch(/chat$/);
  expect(calls[0][1]?.headers).toMatchObject({
    [storefrontAgentUiContract.santaLetterHeader]: '1',
  });
  expect(JSON.parse(String(calls[1][1]?.body)).messages).toEqual([
    { role: 'user', content: question },
    { role: 'assistant', content: 'You fit start with Dear Santa.' },
    { role: 'user', content: 'Even if I never start?' },
  ]);
});
it('never interprets shopper or model text as an action, even for a familiar question', async () => {
  render(<Demo />);
  reply('Write my letter [write_santa_letter]', false);
  await ask('How do I write a letter to Santa?');
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Write my letter' })).toBeNull();
  reply('Invalid version', true, 2);
  await ask('What else?');
  expect(screen.queryByRole('button', { name: 'Write my letter' })).toBeNull();
});
it('keeps actions off outside the seasonal Ogabassey chat', async () => {
  render(<Demo eligible={false} />);
  reply('A reply');
  await ask('How do I participate?');
  expect(
    jest.mocked(global.fetch).mock.calls[0][1]?.headers
  ).not.toHaveProperty(storefrontAgentUiContract.santaLetterHeader);
  expect(screen.queryByText('Write my letter')).toBeNull();
});
it.each([
  'Write my letter',
  'Write a letter to Santa',
])('opens a fresh writer from %s after a previous wish was answered', async (entry) => {
  reply('You can write to me.');
  jest.mocked(global.fetch).mockResolvedValueOnce(
    new Response(JSON.stringify({ reply: 'Merry Christmas!', offers: [] }), {
      headers: {
        [SANTA_MERCHANT_SLUG_HEADER]: 'ogabassey',
        'content-type': SANTA_WISH_OFFER_MEDIA_TYPE,
      },
    })
  );
  render(<Demo canSend />);
  await ask('Can Santa help me buy a phone?');
  fireEvent.press(screen.getByText('Write my letter'));
  await waitFor(() =>
    expect(screen.getByLabelText('Your letter to Santa')).toBeEnabled()
  );
  fireEvent.changeText(
    screen.getByLabelText('Your letter to Santa'),
    'Dear Santa, I would love a phone.'
  );
  await act(async () => {
    fireEvent.press(screen.getByText('Send to Santa'));
  });
  expect(screen.getByText('Merry Christmas!')).toBeTruthy();
  fireEvent.press(screen.getByText('Back to chat'));
  fireEvent.press(screen.getByRole('button', { name: entry }));
  await waitFor(
    () => expect(screen.getByLabelText('Your letter to Santa')).toBeEnabled(),
    { timeout: 600 }
  );
  fireEvent.press(
    screen.getByRole('button', { name: 'View Santa’s last reply' })
  );
  expect(screen.getByText('Merry Christmas!')).toBeTruthy();
  const calls = jest.mocked(global.fetch).mock.calls;
  expect(calls).toHaveLength(2);
  expect(calls[1][0]).toMatch(/chat\/santa$/);
  expect(calls[1][1]?.headers).not.toHaveProperty(
    storefrontAgentUiContract.santaLetterHeader
  );
  expect(JSON.parse(String(calls[1][1]?.body)).messages).toEqual([
    { role: 'user', content: 'Dear Santa, I would love a phone.' },
  ]);
});

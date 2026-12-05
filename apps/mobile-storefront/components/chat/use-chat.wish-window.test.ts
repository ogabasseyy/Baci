import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useUIStore } from '@/stores/ui-store';
import { useChat } from './use-chat';

const mockFulfilSantaCartActions = jest.fn();
jest.mock('./santa-cart', () => ({
  fulfilSantaCartActions: () => mockFulfilSantaCartActions(),
}));
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('expo/fetch', () => ({
  fetch: (...args: Parameters<typeof fetch>) => global.fetch(...args),
}));
jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: jest.fn() }),
}));

const originalFetch = global.fetch;
const opening =
  'Santa starts taking wishes on December 25. You can still ask us a question.';
const closed = 'Santa is taking a break. You can still ask us a question.';
const unavailable =
  'Santa is not taking wishes right now. You can still ask us a question.';

beforeEach(() => {
  useUIStore.setState(useUIStore.getInitialState());
  mockFulfilSantaCartActions.mockClear();
});

afterEach(() => {
  global.fetch = originalFetch;
});

it.each([
  opening,
  closed,
])('shows the authoritative wish-window reply: %s', async (message) => {
  const fetchMock = jest.fn().mockResolvedValue({
    ok: false,
    status: 409,
    json: async () => ({ code: 'SANTA_WISHES_NOT_OPEN', message }),
  });
  global.fetch = fetchMock;
  useUIStore.getState().openChat(undefined, 'wish');
  const { result } = renderHook(() => useChat(true));

  act(() => result.current.handleSend('I wish for a phone.'));

  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current.messages.at(-1)?.text).toBe(message);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(mockFulfilSantaCartActions).not.toHaveBeenCalled();
});

it.each([
  ['unrelated conflict', true, { code: 'ANOTHER_ERROR', message: opening }],
  ['untyped conflict', true, { message: opening }],
  [
    'ordinary enquiries',
    false,
    { code: 'SANTA_WISHES_NOT_OPEN', message: closed },
  ],
])('keeps the usual error handling for %s', async (_case, santaMode, payload) => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: false,
    status: 409,
    json: async () => payload,
  });
  const { result } = renderHook(() => useChat(santaMode));

  act(() => result.current.handleSend('Message'));

  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current.messages.at(-1)?.text).toContain(
    santaMode ? 'workshop is a bit busy' : 'having trouble connecting'
  );
});

it.each([
  ['a missing message', {}],
  ['a non-text message', { message: 42 }],
  ['a blank message', { message: '  ' }],
  ['a message with 201 characters', { message: 'x'.repeat(201) }],
])('shows the neutral wish-window notice for %s', async (_case, payload) => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: false,
    status: 409,
    json: async () => ({ code: 'SANTA_WISHES_NOT_OPEN', ...payload }),
  });
  const { result } = renderHook(() => useChat(true));

  act(() => result.current.handleSend('I wish for a phone.'));

  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current.messages.at(-1)?.text).toBe(unavailable);
  expect(mockFulfilSantaCartActions).not.toHaveBeenCalled();
});

it('accepts a notice with 200 characters after trimming', async () => {
  const message = 'x'.repeat(200);
  global.fetch = jest.fn().mockResolvedValue({
    ok: false,
    status: 409,
    json: async () => ({
      code: 'SANTA_WISHES_NOT_OPEN',
      message: ` ${message} `,
    }),
  });
  const { result } = renderHook(() => useChat(true));

  act(() => result.current.handleSend('I wish for a phone.'));

  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current.messages.at(-1)?.text).toBe(message);
});

import { act, renderHook, waitFor } from '@testing-library/react-native';
import { SANTA_MERCHANT_SLUG_HEADER } from './constants';
import { chatHookFixture } from './use-chat.test-support';

const { state: mockChatState, useChat } = chatHookFixture;

it('the support control starts one staff conversation directly without invoking the AI', async () => {
  const send = jest
    .fn()
    .mockImplementation(async () =>
      Response.json(
        { closed: false, messages: [] },
        { headers: { [SANTA_MERCHANT_SLUG_HEADER]: 'ogabassey' } }
      )
    );
  global.fetch = send;
  mockChatState.isChatOpen = true;
  const { result } = renderHook(() => useChat(false));
  await act(async () => {
    result.current.handleSuggestionPress('Contact support');
  });
  await waitFor(() => expect(send).toHaveBeenCalled());
  expect(send.mock.calls[0]?.[1].headers['x-baci-human-chat']).toBe('start');
  expect(JSON.parse(send.mock.calls[0]?.[1].body).messages).toEqual([
    { role: 'user', content: 'Contact support' },
  ]);
  expect(
    result.current.messages.some((m) => m.role === 'user' && m.supportOnly)
  ).toBe(true);
  await waitFor(() =>
    expect(result.current.messages.at(-1)?.text).toContain(
      'Our team has your conversation'
    )
  );
  expect(result.current.supportActive).toBe(true);
  expect(
    send.mock.calls.filter(
      ([_, init]) => init.headers['x-baci-human-chat'] === 'start'
    )
  ).toHaveLength(1);
});

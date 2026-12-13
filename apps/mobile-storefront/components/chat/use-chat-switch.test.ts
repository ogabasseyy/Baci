import { act, renderHook } from '@testing-library/react-native';
import { chatHookFixture } from './use-chat.test-support';

const { useChat, state } = chatHookFixture;
it('keeps unsent questions separate from Santa chat and restores them after a round trip', () => {
  state.isChatOpen = true;
  const { result, rerender } = renderHook(
    (wish: boolean) => {
      const shopping = useChat(false, !wish);
      const santa = useChat(true, wish);
      return { shopping, santa };
    },
    { initialProps: false }
  );
  expect(result.current.santa.messages).toEqual([]);
  act(() => result.current.shopping.setInput('Is this in stock?'));
  rerender(true);
  expect(result.current.santa.input).toBe('');
  act(() => result.current.santa.setInput('My wish'));
  rerender(false);
  expect(result.current.shopping.input).toBe('Is this in stock?');
  expect(result.current.santa.input).toBe('My wish');
});

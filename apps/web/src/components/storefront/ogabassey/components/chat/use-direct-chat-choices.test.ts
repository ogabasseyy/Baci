import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { it, expect } from 'vitest';
import type { ChatMessage } from './types';
import { useDirectChatChoices } from './use-direct-chat-choices';
it('binds scrollback changes to the originating message and focuses the latest click for the next question only', () => {
  const first = {
    id: 'first',
    slug: 'first',
    name: 'First phone',
    variantId: 'red',
  };
  const second = {
    id: 'second',
    slug: 'second',
    name: 'Second phone',
    variantId: 'black',
  };
  const { result } = renderHook(() => {
    const [messages, set] = useState<ChatMessage[]>([
      { role: 'model', text: 'Earlier' },
      { role: 'user', text: 'Compare' },
      { role: 'model', text: 'Later' },
    ]);
    return { messages, ...useDirectChatChoices(set) };
  });
  act(() => result.current.choose(2, second, 1));
  act(() => result.current.choose(0, first, 3));
  act(() => result.current.choose(2, second, 2));
  const { messages, takeHistory } = result.current;
  expect(messages[0].directChoice).toEqual(first);
  expect(messages[2].directChoice).toEqual(second);
  expect(takeHistory(messages).at(-1)?.directChoice).toEqual(first);
  expect(takeHistory(messages)).toEqual(messages);
});

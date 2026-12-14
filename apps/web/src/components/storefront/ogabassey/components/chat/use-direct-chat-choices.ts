import { type Dispatch, type SetStateAction, useRef } from 'react';
import type { ChatMessage } from './types';

type Choice = NonNullable<ChatMessage['directChoice']>;

export function useDirectChatChoices(
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>
) {
  const focus = useRef<{ index: number; choice: Choice } | null>(null);
  const lastAction = useRef(-1);
  function choose(index: number, choice: Choice, started = performance.now()) {
    // An earlier card can finish loading after the shopper chose a newer one.
    if (started < lastAction.current) return;
    lastAction.current = started;
    focus.current = { index, choice };
    setMessages((prev) =>
      prev[index]?.role === 'model'
        ? prev.with(index, { ...prev[index], directChoice: choice })
        : prev
    );
  }
  function takeHistory(messages: ChatMessage[]) {
    lastAction.current = performance.now();
    const current = focus.current;
    focus.current = null;
    if (!current || messages[current.index]?.role !== 'model') return messages;
    // An earlier card can become the focus without overwriting the newer
    // assistant's own choices. Only the outbound turn gets the focus hint.
    if (current.index === messages.length - 1)
      return messages.with(current.index, {
        ...messages[current.index],
        directChoice: current.choice,
      });
    const hint: ChatMessage = {
      role: 'model',
      text: 'Selected configuration',
      directChoice: current.choice,
    };
    return [...messages, hint];
  }
  return { choose, takeHistory };
}

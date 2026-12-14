import type { DirectCardChoice } from './direct-choice-context';
import { type Dispatch, type SetStateAction, useRef } from 'react';
import type { ChatMessage } from './types';

type Choice = NonNullable<ChatMessage['directChoice']>;

export function useDirectChatChoices(
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>
) {
  const focus = useRef<{ index: number; choice: Choice } | null>(null);
  const lastAction = useRef(-1);
  function choose(index: number, selection: DirectCardChoice, started = performance.now()) {
    // Photos stay in the widget. History carries only the chosen identity.
    const {imageUrl, price, ...choice} = selection;
    // An earlier card can finish loading after the shopper chose a newer one.
    if (started < lastAction.current) return;
    lastAction.current = started;
    focus.current = { index, choice };
    setMessages((prev) => {
      const msg = prev[index];
      if (msg?.role !== 'model') return prev;
      // A closed widget unmounts every card. Restore each card's own choice
      // from its event, without carrying an old colour photo across SKUs.
      const uiEvents = msg.uiEvents?.map((event) => ({
        ...event,
        products: event.products.map((p) =>
          p.id === choice.id && p.slug === choice.slug &&
          (p.selection?.variant_id !== choice.variantId || imageUrl !== undefined)
            ? { ...p, selection: { variant_id: choice.variantId }, imageUrl: imageUrl ?? null, price: price ?? p.price }
            : p
        ),
      }));
      return prev.with(index, { ...msg, uiEvents, directChoice: choice });
    });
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

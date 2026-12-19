import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { hasCatalogProductCue } from '@/app/api/chat/fast-catalog-language';
import { resolveOgabasseyCommerceContext } from '@/app/api/chat/ogabassey-commerce-context';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { canonicalPhoneModel } from './canonical-phone-model';
import { pendingContact } from './pending-contact';
import { hasPendingReceipt } from './shopping-checkpoint';
import { capacity, deviceModels, finishes } from './shopping-evidence';
import { shoppingProvider } from './shopping-provider';

// Keep one service boundary for the isolated interpreter and the planner.
// This check never grants permission to export a string.
export function shoppingConversation(
  messages: readonly OgabasseyChatTurn[],
  prior?: ShoppingState
) {
  return (
    !!prior?.targets.length ||
    !!prior?.coaching ||
    !!prior?.displayed?.length ||
    messages.some(
      (t) =>
        t.role === 'user' &&
        (hasCatalogProductCue(t.content) || !!canonicalPhoneModel(t.content))
    )
  );
}

// This protects sensitive field classes at the trust boundary. It never
// chooses an action, a product or an answer. The same boundary is used by
// every channel, including on a reply to a previously protected prompt.
const financialData =
  /\b(?:wallet|bank|debited|charged|deposit|account|cvv|cvc|mpin|otp|pin|passcode|password|invoice|transaction|basket|check out)\b/iu;
export function protectedExchange(messages: readonly OgabasseyChatTurn[]) {
  if (
    pendingContact(messages) ||
    resolveOgabasseyCommerceContext([...messages]).guarded
  )
    return true;
  const start = messages.findLastIndex((turn) => turn.role === 'assistant');
  return messages
    .slice(Math.max(0, start))
    .some((turn) => financialData.test(turn.content));
}
export function canInterpret(
  messages: readonly OgabasseyChatTurn[],
  prior?: ShoppingState
) {
  return (
    messages.at(-1)?.role === 'user' &&
    shoppingConversation(messages, prior) &&
    !protectedExchange(messages)
  );
}

export function safeShoppingState(prior?: ShoppingState) {
  if (!prior) return true;
  const options = [...prior.targets, prior.coaching?.requirements];
  return (
    options.every(
      (o) =>
        !o?.storage?.some((n) => !capacity(n)) &&
        !o?.colors?.some((f) => !finishes.has(f))
    ) &&
    (!prior.suggestion || capacity(prior.suggestion.gb)) &&
    prior.targets.every((t) => !!canonicalPhoneModel(t.model)) &&
    !prior.displayed?.some((t) => t && !canonicalPhoneModel(t.model))
  );
}

// A semantic frame, a catalogue identifier or a pending server question,
// never a vocabulary check, justifies an advisory recovery request.
export function publicShoppingScope(
  messages: readonly OgabasseyChatTurn[],
  prior?: ShoppingState
) {
  if (!safeShoppingState(prior) || protectedExchange(messages)) return false;
  const current = messages.at(-1);
  if (current?.role !== 'user') return false;
  return (
    !!shoppingProvider.advice() ||
    deviceModels(current.content).length > 0 ||
    hasPendingReceipt(prior)
  );
}

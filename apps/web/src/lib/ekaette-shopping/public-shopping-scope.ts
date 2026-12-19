import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { resolveOgabasseyCommerceContext } from '@/app/api/chat/ogabassey-commerce-context';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { canonicalPhoneModel } from './canonical-phone-model';
import { pendingContact } from './pending-contact';
import { hasPendingReceipt } from './shopping-checkpoint';
import { capacity, finishes, isCatalogueSelection } from './shopping-evidence';
import { shoppingProvider } from './shopping-provider';

// A prompt that collects a private field owns every reply through the
// next assistant turn. Do this before trimming the exchange for planning.
export function protectedExchange(messages: readonly OgabasseyChatTurn[]) {
  return (
    pendingContact(messages) ||
    resolveOgabasseyCommerceContext([...messages]).guarded
  );
}

// Free-form chat is classified inside the isolated worker, before we know
// its topic. This route never authorizes a public model to read a turn.
export function canInterpret(messages: readonly OgabasseyChatTurn[]) {
  return messages.at(-1)?.role === 'user' && !protectedExchange(messages);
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
    isCatalogueSelection(current.content, true) ||
    hasPendingReceipt(prior)
  );
}

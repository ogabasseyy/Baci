import {
  classifyOgabasseyChatTurn,
  type OgabasseyChatTurn,
} from '@/app/api/chat/classify-ogabassey-chat-turn';
import { resolveOgabasseyCommerceContext } from '@/app/api/chat/ogabassey-commerce-context';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { canonicalPhoneModel } from './canonical-phone-model';
import { pendingContact } from './pending-contact';
import { hasPendingReceipt } from './shopping-checkpoint';
import {
  capacity,
  isCatalogueSelection,
  validFinish,
} from './shopping-evidence';
import { shoppingProvider } from './shopping-provider';

// A prompt that collects a private field owns every reply through the
// next assistant turn. Do this before trimming the exchange for planning.
export function turnBoundary(messages: readonly OgabasseyChatTurn[]) {
  const last = messages.at(-1);
  if (last?.role !== 'user' || pendingContact(messages)) return 'workflow';
  const context = resolveOgabasseyCommerceContext([...messages]);
  if (!context.guarded) return 'conversation';
  // A contact detail in a new free-form question can be interpreted
  // privately. It cannot grant a conversational provider access to prose.
  // Existing service workflows retain ownership of their replies.
  if (
    context.explicitPersonal &&
    !context.isolateHistory &&
    !classifyOgabasseyChatTurn(last).currentCommerce
  )
    return 'private';
  return 'workflow';
}
export function protectedExchange(messages: readonly OgabasseyChatTurn[]) {
  return turnBoundary(messages) !== 'conversation';
}

// Free-form chat is classified inside the isolated worker, before we know
// its topic. This route never authorizes a public model to read a turn.
export function canInterpret(messages: readonly OgabasseyChatTurn[]) {
  return turnBoundary(messages) !== 'workflow';
}

export function safeShoppingState(prior?: ShoppingState) {
  if (!prior) return true;
  const options = [...prior.targets, prior.coaching?.requirements];
  return (
    options.every(
      (o) =>
        !o?.storage?.some((n) => !capacity(n)) &&
        !o?.colors?.some((f) => !validFinish(f))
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

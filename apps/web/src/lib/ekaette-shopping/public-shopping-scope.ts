import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { hasCatalogProductCue } from '@/app/api/chat/fast-catalog-language';
import { resolveOgabasseyCommerceContext } from '@/app/api/chat/ogabassey-commerce-context';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { canonicalPhoneModel } from './canonical-phone-model';
import { pendingContact } from './pending-contact';
import { hasPendingReceipt } from './shopping-checkpoint';
import { capacity, finishes } from './shopping-evidence';
import { shoppingProvider } from './shopping-provider';

// Keep one service boundary for the isolated interpreter and the planner.
// This check never grants permission to export a string.
export function canInterpret(
  messages: readonly OgabasseyChatTurn[],
  prior?: ShoppingState
) {
  const current = messages.at(-1);
  const active =
    !!prior?.targets.length || !!prior?.coaching || !!prior?.displayed?.length;
  if (
    !current ||
    (!active &&
      !hasCatalogProductCue(current.content) &&
      !canonicalPhoneModel(current.content))
  )
    return false;
  return (
    messages.at(-1)?.role === 'user' &&
    !pendingContact(messages) &&
    !resolveOgabasseyCommerceContext([...messages]).guarded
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
  if (
    !safeShoppingState(prior) ||
    pendingContact(messages) ||
    resolveOgabasseyCommerceContext([...messages]).guarded
  )
    return false;
  const current = messages.at(-1);
  if (current?.role !== 'user') return false;
  return (
    !!shoppingProvider.advice() ||
    !!canonicalPhoneModel(current.content.trim()) ||
    hasPendingReceipt(prior)
  );
}

import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { hasCatalogProductCue } from '@/app/api/chat/fast-catalog-language';
import { isPublicShoppingText } from '@/app/api/chat/is-public-shopping-text';
import { resolveOgabasseyCommerceContext } from '@/app/api/chat/ogabassey-commerce-context';
import { FAST_CATALOG_AMOUNT } from '@/config/fast-catalog-amount';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { canonicalPhoneModel } from './canonical-phone-model';
import { pendingContact } from './pending-contact';
import { verifiedBudget } from './read-shopping-amounts';
import { hasPendingReceipt } from './shopping-checkpoint';
import { capacity, deviceModels, finishes } from './shopping-evidence';
import { shoppingProvider } from './shopping-provider';

// A prompt that collects a private field owns every reply through the
// next assistant turn. Do this before trimming the exchange for planning.
export function protectedExchange(messages: readonly OgabasseyChatTurn[]) {
  if (
    pendingContact(messages) ||
    resolveOgabasseyCommerceContext([...messages]).guarded
  )
    return true;
  const start = messages.findLastIndex((turn) => turn.role === 'assistant');
  return messages
    .slice(Math.max(0, start))
    .some((turn) =>
      /\b(?:wallet|debited|deposit|account|cvv|cvc|mpin|otp|pin|passcode|password|invoice|transaction|basket|check out|card)\b/iu.test(
        turn.content
      )
    );
}

export function canInterpret(
  messages: readonly OgabasseyChatTurn[],
  prior?: ShoppingState
) {
  const current = messages.at(-1);
  if (current?.role !== 'user' || protectedExchange(messages)) return false;
  const text = current.content;
  // The current request needs its own product evidence. Prior choices may
  // qualify only previously public input, never a new free-form disclosure.
  const product = hasCatalogProductCue(text) || deviceModels(text).length > 0;
  if (!product)
    return (
      !!(
        prior?.targets.length ||
        prior?.coaching ||
        prior?.displayed?.length
      ) && isPublicShoppingText(text)
    );
  const currency = prior?.budget?.currency ?? 'NGN';
  const amounts = text.split(/\s+/u).filter((token) => {
    const match = FAST_CATALOG_AMOUNT.exec(token);
    return match && (match[1] || match[3] || match[4]);
  });
  if (
    amounts.length &&
    (amounts.length !== 1 || !verifiedBudget(text, currency))
  )
    return false;
  return true;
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

import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { hasCatalogProductCue } from '@/app/api/chat/fast-catalog-language';
import { isPublicShoppingText } from '@/app/api/chat/is-public-shopping-text';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { canonicalPhoneModel } from './canonical-phone-model';

// A disclosure boundary only. It never chooses an action, brand, filter or
// answer. Keep unknown vocabulary on the primary provider. Never forward
// free-form assistant replies as evidence that a shopper turn is public.
const vocabulary = new Set(
  `
sizes size capacities finishes colours configurations chosen variants availability
compare compared comparing comparison comparisons recommend recommendation recommended tradeoffs decide deciding
family dad mum parent everyday kids school pictures taking shooting monochrome
photography pictures photos videos record recording edit editing locally local
offline cloud files lots lot games game play long sessions storage camera display
cheaper cheapest savings borrow borrowing credit today alternatives save saving
aside money put shopping before after spend limit per less than needs help works
worth unboxed sealed secondhand look watch for same still care matters down
remaining within pay afford enough changed dropped prefer only later take well
dey make abeg fit wan wey na be small`
    .trim()
    .split(/\s+/)
);
function publicText(text: string) {
  // Normalize explicit currency tokens and formatted large prices only for
  // the privacy vocabulary check. The decision sees the original question.
  const visible = text.replace(
    /(?:(?:₦|\bNGN)\s*\d{5,8}|(?:₦|\bNGN\s*)?\b(?:\d{1,3}(?:,\d{3}){1,2}|\d{1,6}(?:\.\d{1,2})?[km]))\b/giu,
    ' budget '
  );
  return isPublicShoppingText(visible, vocabulary);
}
export function publicShoppingScope(
  messages: readonly OgabasseyChatTurn[],
  prior?: ShoppingState
) {
  const users = messages.filter((t) => t.role === 'user');
  if (!users.length || users.some((t) => !publicText(t.content))) return false;
  if (
    prior?.targets.some(
      (t) =>
        !canonicalPhoneModel(t.model) || t.colors.some((f) => !publicText(f))
    )
  )
    return false;
  if (prior?.displayed?.some((t) => t && !canonicalPhoneModel(t.model)))
    return false;
  return (
    !!prior?.targets.length ||
    !!prior?.displayed?.length ||
    users.some((t) => hasCatalogProductCue(t.content))
  );
}

import 'server-only';
import { ogabasseyVpsCard } from '@/app/api/chat/ogabassey-vps-card';
import { readOgabasseyChatCardContext } from '@/app/api/chat/read-ogabassey-chat-card-context';
import { withTimeout } from '@/app/api/chat/route-helpers';
import { vpsShoppingState } from '@/app/api/chat/vps-shopping-state';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { vpsCardReference } from '@/schemas/ogabassey-vps-card-reference';
import { readShoppingStateHeader } from './read-shopping-state-header';

// A card is a request to change options. Only the current merchant's
// public listing can supply the attributes for the chosen variant.
export async function resolveFocusedPhone(
  merchantId: string,
  content: string,
  prior: ShoppingState | undefined,
  signal: AbortSignal
): Promise<ShoppingState | null | undefined> {
  const focus = readOgabasseyChatCardContext(content)?.focus;
  if (!focus || !('variantId' in focus) || !focus.variantId) return prior;
  const ref = vpsCardReference.safeParse({
    id: focus.id,
    variantId: focus.variantId,
    slug: 'slug' in focus ? focus.slug : null,
  });
  if (!ref.success || signal.aborted) return null;
  const verified = await withTimeout(
    ogabasseyVpsCard(
      merchantId,
      { ...ref.data, price: null },
      'history',
      AbortSignal.any([signal, AbortSignal.timeout(2000)])
    ),
    2000,
    'Selected phone lookup timed out'
  ).catch(() => null);
  if (
    !verified?.selection ||
    verified.selection.variant_id !== ref.data.variantId ||
    signal.aborted
  )
    return null;
  const choice = readShoppingStateHeader(vpsShoppingState([verified]) ?? null);
  if (!choice?.targets[0]) return null;
  const selected = choice.targets[0];
  if (!prior) return choice;
  const matches = prior.targets.flatMap((target, index) =>
    target.model === selected.model &&
    (prior.targets.length === 1 ||
      !prior.productIds?.[index] ||
      prior.productIds[index] === verified.id)
      ? [index]
      : []
  );
  if (matches.length !== 1) {
    if (prior.targets.some((t) => t.model === selected.model)) return null;
    return { ...choice, budget: prior.budget };
  }
  const index = matches[0];
  const targets = prior.targets.map((t, i) =>
    i === index ? { ...t, ...selected } : t
  );
  const selectedSkus = targets.map((_, i) =>
    i === index
      ? (choice.selectedSkus?.[0] ?? null)
      : (prior.selectedSkus?.[i] ?? null)
  );
  const state = { ...prior, targets, selectedSkus };
  delete state.suggestion;
  // An Options change can reverse the comparison shown in the cards.
  const previous = prior.selectedSkus?.[index];
  if (
    previous?.productId !== verified.id ||
    previous.variantId !== verified.selection.variant_id
  ) {
    delete state.lowerStartingPriceIndex;
  }
  if (targets.length === 1) state.productIds = [verified.id];
  else state.focusedIndex = index;
  return state;
}

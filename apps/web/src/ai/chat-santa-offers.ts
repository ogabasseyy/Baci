import {
  parseSantaActions,
  requiresProductSelection,
  stripSantaActions,
} from '@baci/shared/lib';
import {
  parseSantaTeamRequests,
  stripSantaTeamRequests,
} from '@/ai/chat-santa-team-request';
import {
  fetchSantaProductEntry,
  getCachedSantaProductList,
} from '@/ai/santa-data';
import { withTimeout } from '@/app/api/chat/route-helpers';
import { isChatProductInStock } from '@/lib/chatwoot/is-chat-product-in-stock';
import {
  offerWithinSantaTerms,
  type SantaProductTerms,
} from '@/lib/chatwoot/santa-price-terms';
import { createPublicClient } from '@/lib/supabase/public';
import {
  CHAT_SANTA_CARD_SLUG_PATTERN,
  CHAT_SANTA_MAX_OFFERS,
  type ChatSantaOffer,
} from '@/schemas/chat-santa-offer';

/** Shown instead of Santa's own words when a price could not be verified. */
export const SANTA_NO_DEAL_REPLY =
  "Ho ho ho! The elves checked the workshop, and that price would put us both on the naughty list, so I can't approve it. Tell me another wish or a budget and we'll see what Santa can do.";

export const SANTA_GRANTED_FALLBACK_TEXT =
  'Ho ho ho! Your wish is granted. Your offer is below.';

export type SantaVerifiedAnswer = {
  /**
   * Santa's words with no directives in them, or the fixed refusal when
   * dropped. Not shown to the shopper in the store chat.
   */
  reply: string;
  offers: ChatSantaOffer[];
  /** True when the model tried to grant a price the store would not honour. */
  dropped: boolean;
  /** True when Santa wrote an ASK_TEAM line: it wants a person. */
  askedTeam?: boolean;
  /** A listed product a directive named, for the team's note (no price). */
  productHint?: string;
};

/**
 * A product's live price and discount limit, found by the name Santa used or by
 * the id an offer recorded. Null means no Santa price can be honoured on it.
 */
export async function loadSantaProductTerms(
  input: {
    merchantId: string;
    priceNegotiationEnabled: boolean;
    currency: string;
  } & ({ productName: string } | { productId: string })
): Promise<SantaProductTerms | null> {
  // Santa grants only from the products its prompt lists. That list is cached,
  // so it says nothing about today's price or limit: both are read live below.
  if ('productName' in input) {
    const listed = await getCachedSantaProductList(
      input.merchantId,
      input.priceNegotiationEnabled
    );
    if (!listed.some((product) => product.name === input.productName)) {
      return null;
    }
  }

  const supabase = createPublicClient({ clientInfo: 'baci-santa-chat-offer' });
  const query = supabase
    .from('products')
    .select(
      'id, name, slug, price, has_variants, has_condition_offers, variant_model, available_conditions'
    )
    .eq('merchant_id', input.merchantId)
    .eq('status', 'active');
  const { data: product, error } = await ('productId' in input
    ? query.eq('id', input.productId)
    : query.eq('name', input.productName)
  ).maybeSingle();
  // A failed read throws: it is not the same as a refused price.
  if (error) throw new Error('Santa product lookup failed');
  if (!product) return null;
  // A product requiring variant or condition selection cannot be expressed by a chat wish.
  if (requiresProductSelection(product)) return null;
  const slug = product.slug?.trim() ?? '';
  // A price nobody can add from the chat is not granted.
  if (!CHAT_SANTA_CARD_SLUG_PATTERN.test(slug)) return null;
  const livePrice = Number(product.price);
  if (!(livePrice > 0)) return null;
  // The discount limit is listed under the product's name today.
  const entry = await fetchSantaProductEntry(
    input.merchantId,
    input.priceNegotiationEnabled,
    product.name,
    livePrice
  );
  if (!entry) return null;
  // Never grant a price on an item the chat would refuse to add.
  const inStock = await isChatProductInStock({
    merchantId: input.merchantId,
    slug,
    currency: input.currency,
  });
  if (!inStock) return null;
  return {
    productId: product.id,
    slug,
    name: product.name,
    catalogPrice: livePrice,
    maxDiscountPercentage: entry.max_discount_percentage,
  };
}

/** One granted price checked against today's terms. */
async function verifySantaOffer(input: {
  merchantId: string;
  priceNegotiationEnabled: boolean;
  currency: string;
  productName: string;
  grantedPrice: number;
}): Promise<ChatSantaOffer | null> {
  const terms = await loadSantaProductTerms(input);
  return (
    terms && offerWithinSantaTerms(terms, input.grantedPrice, input.currency)
  );
}

const UNPARSED_ACTION_RE = /\bACTION\s*:\s*(?:ADD_TO_CART|ASK_TEAM)\b/i;

const HINT_TIMEOUT_MS = 1_500;

/** The first name a directive used that Santa's catalog lists, if any. */
async function listedProductHint(
  input: {
    merchantId: string;
    priceNegotiationEnabled: boolean;
    timeoutMs?: number;
  },
  names: readonly string[]
): Promise<string | undefined> {
  if (names.length === 0) return undefined;
  try {
    // Only a hint for the team's note: it never holds the handover back.
    const listed = await withTimeout(
      getCachedSantaProductList(
        input.merchantId,
        input.priceNegotiationEnabled
      ),
      Math.min(HINT_TIMEOUT_MS, input.timeoutMs ?? HINT_TIMEOUT_MS),
      'Santa product hint timed out'
    );
    const known = new Set(listed.map((product) => product.name));
    return names.find((name) => known.has(name));
  } catch {
    return undefined;
  }
}

/**
 * Checks Santa's directives. Every ACTION line is checked here against the
 * catalog and the product's maximum discount; if any line fails or any
 * malformed ACTION marker remains, none is honoured and the answer is marked
 * dropped. An ASK_TEAM line grants nothing: it only marks that Santa wants a
 * person. Santa's words never reach the shopper: `decideSantaWishReply` sends
 * store-written lines.
 */
export async function verifySantaAnswer(input: {
  text: string;
  merchantId: string;
  priceNegotiationEnabled: boolean;
  currency: string;
  timeoutMs?: number;
}): Promise<SantaVerifiedAnswer> {
  const actions = parseSantaActions(input.text);
  const teamNames = parseSantaTeamRequests(input.text);
  const visible = stripSantaTeamRequests(stripSantaActions(input.text));
  // Only looked up when the answer goes to a person, after any price check.
  const hint = async () => {
    const productHint = await listedProductHint(input, [
      ...actions.map((action) => action.productName),
      ...teamNames,
    ]);
    return productHint ? { productHint } : {};
  };
  const refuse = async (): Promise<SantaVerifiedAnswer> => ({
    reply: SANTA_NO_DEAL_REPLY,
    offers: [],
    dropped: true,
    ...(await hint()),
  });
  if (UNPARSED_ACTION_RE.test(visible)) return refuse();
  if (teamNames.length > 0) {
    return {
      reply: visible,
      offers: [],
      dropped: false,
      askedTeam: true,
      ...(await hint()),
    };
  }
  if (actions.length === 0) {
    return { reply: visible, offers: [], dropped: false };
  }
  if (actions.length > CHAT_SANTA_MAX_OFFERS) return refuse();
  try {
    const verifyAll = Promise.all(
      actions.map((action) =>
        verifySantaOffer({
          merchantId: input.merchantId,
          priceNegotiationEnabled: input.priceNegotiationEnabled,
          currency: input.currency,
          productName: action.productName,
          grantedPrice: action.price,
        })
      )
    );
    const checked = input.timeoutMs
      ? await withTimeout(
          verifyAll,
          input.timeoutMs,
          'Santa offer verification timed out'
        )
      : await verifyAll;
    const offers = checked.filter(
      (offer): offer is ChatSantaOffer => offer !== null
    );
    if (offers.length !== actions.length) return refuse();
    return {
      reply: visible || SANTA_GRANTED_FALLBACK_TEXT,
      offers,
      dropped: false,
    };
  } catch {
    return refuse();
  }
}

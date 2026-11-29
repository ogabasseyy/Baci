import {
  parseSantaActions,
  requiresProductSelection,
  stripSantaActions,
} from '@baci/shared/lib';
import {
  claimsUnverifiedSantaGrant,
  disclosesSantaSecrets,
  mentionsOtherAmounts,
  promisesPaymentPlan,
} from '@/ai/chat-santa-grant-claim';
import {
  parseSantaTeamRequests,
  type SantaTeamRequest,
  santaTeamRequestLine,
  shopperAskedForTeam,
  stripSantaTeamRequests,
  teamRequestFromTerms,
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
import { CHAT_AUTO_REPLY_MAX_LENGTH } from '@/schemas/chat-auto-reply';
import {
  CHAT_SANTA_CARD_SLUG_PATTERN,
  CHAT_SANTA_MAX_OFFERS,
  type ChatSantaOffer,
} from '@/schemas/chat-santa-offer';

/** Shown instead of Santa's own words when a price could not be verified. */
export const SANTA_NO_DEAL_REPLY =
  "Ho ho ho! The elves checked the workshop, and that price would put us both on the naughty list, so I can't approve it. Tell me another wish or a budget and we'll see what Santa can do.";

/** Shown when Santa asked the team but wrote no words of its own. */
export const SANTA_TEAM_REQUEST_REPLY =
  "Ho ho ho! I've passed your wish to the elves at the workshop. A member of the team will look at it here in this chat.";

const SANTA_GRANTED_FALLBACK_TEXT =
  'Ho ho ho! Your wish is granted. Your offer is below.';

export type SantaVerifiedAnswer = {
  /** What the customer sees: Santa's words with no directives in them. */
  reply: string;
  offers: ChatSantaOffer[];
  /** True when the model tried to grant a price the store would not honour. */
  dropped: boolean;
  /** A wish Santa asked the store's team to decide, checked by the store. */
  teamRequest?: SantaTeamRequest;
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

/**
 * A team request checked against the product's live price and limit (never
 * the cached list), or none when it names nothing real, Santa could approve
 * it itself, or the check fails or outlives the shared deadline.
 */
async function checkTeamRequest(
  input: {
    merchantId: string;
    priceNegotiationEnabled: boolean;
    currency: string;
    timeoutMs?: number;
  },
  request: { productName: string; price: number; currency?: string }
): Promise<SantaTeamRequest | null> {
  // An offer in another currency is not a number in this store's money.
  if (request.currency && request.currency !== input.currency) return null;
  try {
    const lookup = loadSantaProductTerms({
      merchantId: input.merchantId,
      priceNegotiationEnabled: input.priceNegotiationEnabled,
      currency: input.currency,
      productName: request.productName,
    });
    const terms = input.timeoutMs
      ? await withTimeout(
          lookup,
          input.timeoutMs,
          'Santa team request check timed out'
        )
      : await lookup;
    return terms
      ? teamRequestFromTerms(terms, request.price, input.currency)
      : null;
  } catch {
    return null;
  }
}

/**
 * Santa's words for a team request, kept only when they name no other price,
 * then the fixed line naming the exact wish the team receives.
 */
function teamRequestReply(visible: string, request: SantaTeamRequest): string {
  const words = visible.split(request.productName).join(' ');
  const own =
    visible &&
    !mentionsOtherAmounts(words, [request.offeredPrice, request.catalogPrice])
      ? visible
      : SANTA_TEAM_REQUEST_REPLY;
  const line = santaTeamRequestLine(request);
  // Santa's words are shortened, never the fixed line after them.
  const room = Math.max(0, CHAT_AUTO_REPLY_MAX_LENGTH - line.length - 2);
  return `${own.slice(0, room).trimEnd()}\n\n${line}`;
}

/**
 * Turns Santa's raw text into what the customer may see. Every ACTION line is
 * checked here against the catalog and the product's maximum discount; if any
 * line fails or any malformed ACTION marker remains, none is honoured and
 * Santa's own words are replaced by a fixed refusal. Words that promise a
 * price with no checked line behind them are refused the same way. One
 * ASK_TEAM line may ask a person to decide a wish; it grants nothing.
 */
export async function verifySantaAnswer(input: {
  text: string;
  merchantId: string;
  priceNegotiationEnabled: boolean;
  currency: string;
  timeoutMs?: number;
  /** The shopper's current message: a team request needs their ask or yes. */
  shopperMessage?: string;
}): Promise<SantaVerifiedAnswer> {
  const actions = parseSantaActions(input.text);
  const teamRequests = parseSantaTeamRequests(input.text);
  const visible = stripSantaTeamRequests(stripSantaActions(input.text));
  const refused: SantaVerifiedAnswer = {
    reply: SANTA_NO_DEAL_REPLY,
    offers: [],
    dropped: true,
  };
  if (UNPARSED_ACTION_RE.test(visible)) return refused;
  // Santa's limits come from costs: words that state them are never shown.
  if (disclosesSantaSecrets(visible)) return refused;
  // No financing has been checked, so none may be promised.
  if (promisesPaymentPlan(visible)) return refused;
  // Granting and asking a person in one breath contradict each other.
  if (teamRequests.length > 1 || (teamRequests[0] && actions.length > 0)) {
    return refused;
  }
  if (actions.length === 0) {
    if (claimsUnverifiedSantaGrant(visible)) return refused;
    const [asked] = teamRequests;
    if (asked && !shopperAskedForTeam(input.shopperMessage)) return refused;
    const teamRequest = asked ? await checkTeamRequest(input, asked) : null;
    // Santa's words promise a person; with no checked request nobody would come.
    if (asked && !teamRequest) return refused;
    if (!teamRequest) return { reply: visible, offers: [], dropped: false };
    return {
      reply: teamRequestReply(visible, teamRequest),
      offers: [],
      dropped: false,
      teamRequest,
    };
  }
  if (actions.length > CHAT_SANTA_MAX_OFFERS) return refused;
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
    if (offers.length !== actions.length) return refused;
    // Words may only name the prices these checked lines carry.
    const backed = offers.flatMap((offer) => [
      offer.grantedPrice,
      offer.catalogPrice,
    ]);
    // A number inside a product's own name ("256 GB", "2022") is not a price.
    const wordsWithoutNames = offers.reduce(
      (text, offer) => text.split(offer.name).join(' '),
      visible
    );
    if (claimsUnverifiedSantaGrant(wordsWithoutNames, backed)) return refused;
    return {
      reply: visible || SANTA_GRANTED_FALLBACK_TEXT,
      offers,
      dropped: false,
    };
  } catch {
    return refused;
  }
}

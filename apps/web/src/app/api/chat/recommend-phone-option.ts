import { chooseMerchantOffer } from '@/lib/ekaette-shopping/choose-merchant-offer';
import type { PhoneAssessment } from '@/schemas/ekaette-phone-ranking';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { formatPhoneStorage } from './format-phone-storage';
import type { PhoneShoppingResult } from './phone-shopping-result';
import { presentPhoneShoppingReply } from './present-phone-shopping-reply';

type Goal = NonNullable<ShoppingPlan['buyingGoal']>;
const reasons = {
  photo_library:
    'I’d leave room for your photos and the occasional video so you won’t have to keep clearing your gallery.',
  large_files:
    'Large apps and video files fill a phone quickly. Extra space means less time moving files around.',
  offline:
    'Keeping downloads on the phone takes more space, especially when you can’t rely on a connection.',
  cloud:
    'If you regularly back up and remove local copies, you can spend less on built-in storage.',
  growth:
    'I’d leave room for your apps and files to grow over the next few years.',
  everyday:
    'That balances everyday apps and photos with the cost of extra space.',
  savings:
    'That has the lowest starting price among the options I could verify.',
};

// Rank only the intersection of current stock, hard preferences and budget.
// A suggestion never selects a colour or adds anything to the cart.
export function recommendPhoneOption(
  results: PhoneShoppingResult[],
  goal: Goal,
  money: Intl.NumberFormat,
  assessment?: PhoneAssessment,
  previousPick?: { index: number; gb: number; condition?: string },
  practicalAdvice?: string,
  planned = false
) {
  const offers = results.flatMap(({ facts, products, productName }, index) => {
    if (!productName || products.length !== 1 || facts?.min === undefined)
      return [];
    return (facts.offers ?? [])
      .filter((o) => o.gb > 0 && o.price > 0 && Number.isFinite(o.price))
      .map((o) => ({ ...o, tier: o.gb, index, productName }));
  });
  if (
    !offers.length ||
    results.some(
      (r) =>
        (!r.facts?.failure && r.facts?.min === undefined) ||
        r.catalogUnavailable
    )
  )
    return null;
  const minimizePrice = goal.use === 'savings';
  // The selector honours a verified pair first. Unverified model output
  // must never change the fallback used when that comparison fails.
  const floor = minimizePrice ? 0 : (goal.preferredGB ?? (planned ? 0 : 128));
  const cheapest = (a: (typeof offers)[number], b: (typeof offers)[number]) =>
    a.price - b.price || b.gb - a.gb;
  const choice =
    assessment?.choice === undefined
      ? assessment?.preferred
      : assessment.choice;
  const decision = chooseMerchantOffer(
    offers,
    floor,
    choice ?? null,
    assessment?.tiers,
    minimizePrice
  );
  if (!decision) return null;
  const saved =
    previousPick &&
    offers
      .filter(
        (o) =>
          o.index === previousPick.index &&
          o.gb === previousPick.gb &&
          (!previousPick.condition || o.condition === previousPick.condition)
      )
      .sort(cheapest)[0];
  const best = saved ?? decision.best;
  const peer =
    best.index === decision.best.index ? decision.peer : decision.best;
  const matched =
    decision.matched &&
    best === decision.best &&
    (peer ||
      results.every((r, index) => index === best.index || r.facts?.failure));
  const size = formatPhoneStorage(best.gb);
  const name = [best.condition?.replace('_', ' '), best.productName]
    .filter(Boolean)
    .join(' ');
  const lines = goal.explain
    ? []
    : [
        `I’d pick the ${name} with ${size}${best.color ? ` in ${best.color}` : ''}, starting at ${money.format(best.price)}.`,
      ];
  if (!matched && !saved && best.gb < floor)
    lines.push(
      `It’s a compromise. That’s the most space I could confirm for your requirements. You’ll need to move files off the phone more often.`
    );
  else if (peer && practicalAdvice && results.every((r) => !r.spec)) {
    // Without external evidence the model can advise on workload, while
    // comparative claims come exclusively from the two verified offers.
    const delta = best.gb - peer.gb;
    lines.push(
      practicalAdvice,
      delta === 0
        ? 'Both options have the same storage.'
        : `The ${name} has ${formatPhoneStorage(Math.abs(delta))} ${delta > 0 ? 'more' : 'less'} storage than the alternative.`
    );
  } else if (practicalAdvice && !(assessment?.explanation && matched))
    lines.push(practicalAdvice);
  else if (planned) lines.push(reasons[goal.use]);
  else if (assessment) {
    if (assessment.explanation && matched) lines.push(assessment.explanation);
    else if (saved) lines.push(reasons[goal.use]);
    else if (assessment.preferred === best.index)
      lines.push('The manufacturer evidence favours it for your priority.');
    else if (assessment.preferred != null && peer)
      lines.push(reasons[goal.use]);
    else
      lines.push(
        'I couldn’t verify a technical advantage worth paying extra for.',
        reasons[goal.use]
      );
  } else lines.push(reasons[goal.use]);
  const peers = offers.filter(
    (o) => o.index === best.index && o.condition === best.condition
  );
  const larger = peers.filter((o) => o.gb > best.gb).sort(cheapest)[0];
  const smaller = peers
    .filter((o) => o.gb < best.gb && o.price < best.price)
    .sort((a, b) => b.gb - a.gb || cheapest(a, b))[0];
  if (peer) {
    const peerName = [
      peer.condition !== best.condition
        ? peer.condition?.replace('_', ' ')
        : undefined,
      peer.productName,
    ]
      .filter(Boolean)
      .join(' ');
    const difference = peer.price - best.price;
    const saving =
      difference > 0
        ? ` You save ${money.format(difference)} with the ${name}.`
        : difference < 0
          ? ` That’s ${money.format(-difference)} less than my pick.`
          : '';
    lines.push(
      `The ${peerName} with ${formatPhoneStorage(peer.gb)} starts at ${money.format(peer.price)}.${saving}`
    );
  } else if (larger && larger.price > best.price && best.gb >= floor) {
    lines.push(
      `${formatPhoneStorage(larger.gb)} starts at ${money.format(larger.price)}, ${money.format(larger.price - best.price)} more.`
    );
  } else if (smaller && best.gb >= floor) {
    lines.push(
      `If you’d rather save ${money.format(best.price - smaller.price)}, ${formatPhoneStorage(smaller.gb)} starts at ${money.format(smaller.price)}.`
    );
  }
  if (goal.explain) {
    lines.push(
      `The ${name} with ${size} starts at ${money.format(best.price)}.`
    );
  }
  for (const result of results)
    if (result.facts?.failure) lines.push(result.line);
  // Quote the actual tiers in the comparison. One card per product ID,
  // with the recommended tier winning if both targets share that ID.
  const prices = new Map<string, number>();
  for (const offer of [peer, best]) {
    if (offer) prices.set(results[offer.index].products[0].id, offer.price);
  }
  const cards = results.map((result) => ({
    ...result,
    products: result.products.map((product) => ({
      ...product,
      price: prices.get(product.id) ?? product.price,
    })),
  }));
  return {
    ...presentPhoneShoppingReply(cards, []),
    text: lines.join(' '),
    suggestion: { index: best.index, gb: best.gb, condition: best.condition },
  };
}

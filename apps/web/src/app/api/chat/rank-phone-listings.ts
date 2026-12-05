import type { ChatProductResult } from '@/ai/chat-product-result';
import { isMatchingPhoneListing } from './is-matching-phone-listing';
import type { parsePhoneOptions } from './ogabassey-phone-options';
import { scorePhoneListing } from './score-phone-listing';

export function rankPhoneListings(
  products: ChatProductResult[],
  model: string,
  selection: ReturnType<typeof parsePhoneOptions>
) {
  const exactMatches = products.filter((candidate) =>
    isMatchingPhoneListing(candidate, model)
  );
  const ranked = exactMatches.flatMap((candidate) => {
    const score = scorePhoneListing(candidate.name, selection);
    return score === null ? [] : [{ candidate, score }];
  });
  const bestScore = Math.max(0, ...ranked.map(({ score }) => score));
  return {
    modelFound: exactMatches.length > 0,
    tied: ranked
      .filter(({ score }) => score === bestScore)
      .map(({ candidate }) => candidate),
    alternatives: ranked
      .filter(({ score }) => score < bestScore)
      .sort((left, right) => right.score - left.score)
      .map(({ candidate }) => candidate),
  };
}

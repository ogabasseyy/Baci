import { getOgabasseyPhoneSpecTopic } from '@/app/api/chat/get-ogabassey-phone-spec-topic';
import { parseRequestedPhoneOptions } from '@/app/api/chat/ogabassey-phone-options';

const SHOPPING_CUE =
  /\b(?:how much|price|costs?|stock(?![ -]+market\b)|availability|available|left in store|capacity|storage|colou?rs?|condition|finishes|under warranty|worth (?:it|buying)|buys?|compare|comparison|vs\.?|versus|cheaper|cheapest|value for money|recommend\w*|pick|prefer|budget|afford|options?|(?:the )?(?:first|second|former|latter) (?:one|phone|model|option))\b/i;
const SHORT_REFERENCE =
  /^(?:why(?: (?:is that|so))?|(?:the )?(?:first|second|former|latter)(?: (?:one|phone|model|option))?|both|either|which(?: one)?|what about (?:it|them|the other one))[.!?\s]*$/i;
const REFERENTIAL_QUESTION =
  /^(?:and\s+)?(?:can|could|does?|is|are|will|would|should|how\s+(?:long|many|much)|what\s+about)\s+(?:(?:you|i|we)\s+(?:get|have|buy|prefer|pick|sell|recommend)\s+)?(?:it|they|them|both|either|that (?:phone|one)|this (?:phone|one)|the (?:other|first|second))\b/i;

const QUESTION_START =
  /^(?:who|what|why|when|where|which|how|is|are|can|could|do|does|did|should|would|will|was|were)\b/i;
const RETRY = /^(?:please\s+)?(?:try|check)\s+again(?:\s+please)?[.!?\s]*$/i;
const CURRENT_CHOICE =
  '(?:it|they|both|that one|this one|the (?:first|second) one)';
const CURRENT_STATUS = new RegExp(
  `^(?:how much (?:is|are) ${CURRENT_CHOICE}|(?:is|are) ${CURRENT_CHOICE} (?:in stock|available)|what(?:'s| is) (?:its|their|the) price)[.!?\\s]*$`,
  'i'
);

export function isPhoneShoppingRetry(text: string): boolean {
  return RETRY.test(text.trim());
}

export function rechecksCurrentPhoneChoice(text: string): boolean {
  return isPhoneShoppingRetry(text) || CURRENT_STATUS.test(text.trim());
}

export function hasPhoneShoppingFollowUp(text: string) {
  const question = text.trim();
  if (
    SHOPPING_CUE.test(question) ||
    SHORT_REFERENCE.test(question) ||
    isPhoneShoppingRetry(question) ||
    REFERENTIAL_QUESTION.test(question) ||
    getOgabasseyPhoneSpecTopic(question)
  )
    return true;
  if (QUESTION_START.test(question)) return false;
  const { storage, colors, conditions, cleared } =
    parseRequestedPhoneOptions(question);
  return Boolean(
    storage.length || colors.length || conditions.length || cleared?.length
  );
}

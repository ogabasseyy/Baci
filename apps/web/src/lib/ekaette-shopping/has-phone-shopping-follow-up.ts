import { getOgabasseyPhoneSpecTopic } from '@/app/api/chat/get-ogabassey-phone-spec-topic';
import { parseRequestedPhoneOptions } from '@/app/api/chat/parse-requested-phone-options';
import { readBatteryHealthIntent } from '@/app/api/chat/read-battery-health-intent';
import { isPhoneShoppingRetry } from './is-phone-shopping-retry';

const SHOPPING_CUE =
  /\b(?:how much|price|costs?|stock(?![ -]+market\b)|availability|available|left in store|capacity|storage|colou?rs?|condition|finishes|under warranty|worth (?:it|buying)|buys?|compare|comparison|vs\.?|versus|cheaper|cheapest|value for money|recommend\w*|pick|prefer|budget|afford|options?|(?:the )?(?:first|second|former|latter) (?:one|phone|model|option))\b/i;
const SHORT_REFERENCE =
  /^(?:why(?: (?:is that|so))?|(?:the )?(?:first|second|former|latter)(?: (?:one|phone|model|option))?|both|either|which(?: one)?|what about (?:it|them|the other one))[.!?\s]*$/i;
const REFERENTIAL_QUESTION =
  /^(?:and\s+)?(?:can|could|is|are|will|would|should|how\s+(?:long|many|much)|what\s+about)\s+(?:(?:you|i|we)\s+(?:get|have|buy|prefer|pick|sell|recommend)\s+)?(?:it|they|them|both|either|that (?:phone|one)|this (?:phone|one)|the (?:other|first|second))\b/i;
const DO_SHOPPING_QUESTION =
  /^(?:and\s+)?(?:do\s+(?:you|i|we|they)\s+(?:get|have|buy|prefer|pick|sell|recommend)\s+(?:it|them|both|either|that|this|the (?:other|first|second))|do(?:es)?\s+(?:it|they|both|either|(?:that|this) (?:phone|one)|the (?:other|first|second)(?: one)?)\s+(?:have|support|come\s+(?:in|with)|work\s+with))\b/i;

export function hasPhoneShoppingFollowUp(text: string) {
  const question = text.trim();
  if (
    SHOPPING_CUE.test(question) ||
    SHORT_REFERENCE.test(question) ||
    isPhoneShoppingRetry(question) ||
    REFERENTIAL_QUESTION.test(question) ||
    DO_SHOPPING_QUESTION.test(question) ||
    getOgabasseyPhoneSpecTopic(question) ||
    readBatteryHealthIntent(question) === 'requirement'
  )
    return true;
  const { storage, colors, conditions, cleared } =
    parseRequestedPhoneOptions(question);
  return Boolean(
    storage.length || colors.length || conditions.length || cleared?.length
  );
}

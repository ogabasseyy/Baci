import { hasOgabasseyTransactionalIntent } from '@/app/api/chat/has-ogabassey-transactional-intent';
import { parseRequestedPhoneOptions } from '@/app/api/chat/parse-requested-phone-options';
import { shouldDeferPhoneIntent } from '@/app/api/chat/should-defer-phone-intent';
import { isPhoneShoppingRetry } from './is-phone-shopping-retry';

const CURRENT_CHOICE =
  '(?:it|they|both|that one|this one|the (?:first|second) one)';
const CURRENT_STATUS = new RegExp(
  `^(?:how much (?:is|are) ${CURRENT_CHOICE}|(?:is|are) ${CURRENT_CHOICE} (?:in stock|available)|what(?:'s| is) (?:its|their|the) price)[.!?\\s]*$`,
  'i'
);

const CHOICE_WITH_OPTIONS =
  '(?:it|(?:this|that)(?: (?:one|phone))?) (?:in|with)';
const CONFIGURED_STATUS = new RegExp(
  `^(?:(?:do you (?:have|stock)|can i (?:get|buy)) ${CHOICE_WITH_OPTIONS}\\b|(?:is|are) ${CHOICE_WITH_OPTIONS} .+ (?:in stock|available)[.!?]*$|(?:the )?(?:first|second|former|latter) (?:one|phone|model|option)[,:]\\s*(?:is|are) .+ (?:in stock|available)[.!?]*$)`,
  'i'
);

export function rechecksCurrentPhoneChoice(text: string): boolean {
  const question = text.trim();
  if (isPhoneShoppingRetry(question) || CURRENT_STATUS.test(question))
    return true;
  if (
    !CONFIGURED_STATUS.test(question) ||
    hasOgabasseyTransactionalIntent(question) ||
    shouldDeferPhoneIntent(question, false)
  )
    return false;
  const { storage, conditions, colors } = parseRequestedPhoneOptions(question);
  return Boolean(storage.length || conditions.length || colors.length);
}

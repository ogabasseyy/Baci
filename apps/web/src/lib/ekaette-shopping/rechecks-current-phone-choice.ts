import { parseRequestedPhoneOptions } from '@/app/api/chat/parse-requested-phone-options';
import { isPhoneShoppingRetry } from './is-phone-shopping-retry';

const CURRENT_CHOICE =
  '(?:it|they|both|that one|this one|the (?:first|second) one)';
const CURRENT_STATUS = new RegExp(
  `^(?:how much (?:is|are) ${CURRENT_CHOICE}|(?:is|are) ${CURRENT_CHOICE} (?:in stock|available)|what(?:'s| is) (?:its|their|the) price)[.!?\\s]*$`,
  'i'
);

const CONFIGURED_STATUS =
  /^(?:(?:do you (?:have|stock)|can i (?:get|buy)) (?:it|(?:this|that)(?: (?:one|phone))?) (?:in|with)\b|(?:the )?(?:first|second|former|latter) (?:one|phone|model|option)[,:]\s*(?:is|are) .+ (?:in stock|available)[.!?]*$)/i;

export function rechecksCurrentPhoneChoice(text: string): boolean {
  const question = text.trim();
  if (isPhoneShoppingRetry(question) || CURRENT_STATUS.test(question))
    return true;
  if (!CONFIGURED_STATUS.test(question)) return false;
  const { storage, conditions, colors } = parseRequestedPhoneOptions(question);
  return Boolean(storage.length || conditions.length || colors.length);
}

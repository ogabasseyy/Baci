import { hasOgabasseyTransactionalIntent } from '@/app/api/chat/has-ogabassey-transactional-intent';
import { omitPhoneOptions } from '@/app/api/chat/omit-phone-options';
import { parseRequestedPhoneOptions } from '@/app/api/chat/parse-requested-phone-options';
import { shouldDeferPhoneIntent } from '@/app/api/chat/should-defer-phone-intent';
import { isPhoneShoppingRetry } from './is-phone-shopping-retry';

const CURRENT_CHOICE =
  '(?:it|they|both|(?:that|this)(?: one)?|the (?:first|second) one)';
const AVAILABILITY = '(?:(?:currently|still) )?(?:in stock|available)';
const CURRENT_STATUS = new RegExp(
  `^(?:how much (?:is|are) ${CURRENT_CHOICE}|(?:is|are|do you have) ${CURRENT_CHOICE} ${AVAILABILITY}|what(?:'s| is) (?:its|their|the) price)[.!?\\s]*$`,
  'i'
);

const CHOICE_WITH_OPTIONS = `(?:it|(?:this|that)(?: (?:one|phone))?)(?: ${AVAILABILITY})? (?:in|with)`;
const OPTION_QUESTION_WORDS =
  'a|an|any|the|of|in|with|and|or|only|storage|capacity|colou?rs?|conditions?|version|variant|finish|please|in stock|available';
const CONFIGURED_STATUS = new RegExp(
  `^(?:(?:do you (?:have|stock)|can i (?:get|buy)|how much (?:is|are)|is|are) ${CHOICE_WITH_OPTIONS}|(?:the )?(?:first|second|former|latter) (?:one|phone|model|option)(?:[,:]\\s*|\\s+)(?:is|are))\\b(?:[\\s,/:+/-]*\\b(?:${OPTION_QUESTION_WORDS})\\b)*[.!?\\s]*$`,
  'i'
);

export function rechecksCurrentPhoneChoice(text: string): boolean {
  const question = text.trim();
  if (isPhoneShoppingRetry(question) || CURRENT_STATUS.test(question))
    return true;
  if (
    !CONFIGURED_STATUS.test(omitPhoneOptions(question)) ||
    hasOgabasseyTransactionalIntent(question) ||
    shouldDeferPhoneIntent(question, false)
  )
    return false;
  const { storage, conditions, colors, cleared } =
    parseRequestedPhoneOptions(question);
  return Boolean(
    storage.length || conditions.length || colors.length || cleared?.length
  );
}

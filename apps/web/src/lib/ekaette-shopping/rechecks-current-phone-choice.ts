import { isPhoneShoppingRetry } from './is-phone-shopping-retry';

const CURRENT_CHOICE =
  '(?:it|they|both|that one|this one|the (?:first|second) one)';
const CURRENT_STATUS = new RegExp(
  `^(?:how much (?:is|are) ${CURRENT_CHOICE}|(?:is|are) ${CURRENT_CHOICE} (?:in stock|available)|what(?:'s| is) (?:its|their|the) price)[.!?\\s]*$`,
  'i'
);

export function rechecksCurrentPhoneChoice(text: string): boolean {
  return isPhoneShoppingRetry(text) || CURRENT_STATUS.test(text.trim());
}

import { getPhoneLookupSubject } from './get-phone-lookup-subject';
import { hasUnrecognizedHandset } from './has-unrecognized-handset';
import { isPhoneOptionOnlyText } from './is-phone-option-only-text';
import { omitPhoneOptions } from './omit-phone-options';
import { parseRequestedPhoneOptions } from './parse-requested-phone-options';

const PHONE_REFERENT =
  /^(?:(?:the\s+)?(?:first|second|former|latter|cheaper)\b|(?:it|they|both|one)\b|(?:this|that|those|these)(?=\s*(?:$|[?.!,])|\s+(?:ones?|phones?|handsets?)\b|\s+(?:(?:currently|still)\s+)?(?:in stock|available|sold out)\s*[?!.]*$)|(?:the\s+)?(?:(?:used|new|open[ -]box|unlocked)\s+)?(?:phones?|handsets?|ones?)\b|(?:the\s+)?\d+\s*[gt]b\b)/i;

const BARE_CONFIGURATION =
  /^(?:(?:in|a|an|the)\s+)?(?:brand[ -]new|new|used|open[ -]box|unlocked|black|white|blue|pink|green|red|purple|silver|gold|gray|grey|any(?:thing)?)(?:\s+ones?)?(?:\s+please)?[?.!]*$/i;
const PRICE_REFINEMENT =
  /^(?:(?:the|its|their|your)(?:\s+(?:lowest|best|current|latest|normal|retail|starting))?|lowest|best|current|latest|normal|retail|starting)$/i;
const DIRECT_REFINEMENT =
  /^(?:more|(?:(?:some|more|other|the|available)\s+)?(?:options?|choices?|specs?|details?|storage|colou?rs?|photos?|pictures?))(?:\s+please)?[?.!]*$/i;

export function isUnrelatedPhoneDetailQuestion(text: string) {
  if (hasUnrecognizedHandset(text)) return true;
  const lookup = getPhoneLookupSubject(text);
  const subject = lookup?.value;
  // Explicit pronoun lookups preserve the previous behavior. A new lookup
  // can apply options to the active phone only when its subject consists
  // entirely of recognized configuration terms.
  const qualifiedReference =
    subject && /^(?:this|that)\s+(?:in|with)\b/i.test(subject)
      ? parseRequestedPhoneOptions(subject)
      : undefined;
  const configurationOptions =
    subject && isPhoneOptionOnlyText(omitPhoneOptions(subject))
      ? parseRequestedPhoneOptions(subject)
      : undefined;
  return Boolean(
    subject &&
      !qualifiedReference?.storage.length &&
      !qualifiedReference?.colors.length &&
      !qualifiedReference?.conditions.length &&
      !qualifiedReference?.cleared?.length &&
      !configurationOptions?.storage.length &&
      !configurationOptions?.colors.length &&
      !configurationOptions?.conditions.length &&
      !PHONE_REFERENT.test(subject) &&
      !BARE_CONFIGURATION.test(subject) &&
      !(lookup?.kind === 'postfix' && PRICE_REFINEMENT.test(subject)) &&
      !(
        lookup?.kind === 'direct' &&
        (DIRECT_REFINEMENT.test(subject) ||
          subject
            .split(/\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+/i)
            .every((value) => BARE_CONFIGURATION.test(value)))
      )
  );
}

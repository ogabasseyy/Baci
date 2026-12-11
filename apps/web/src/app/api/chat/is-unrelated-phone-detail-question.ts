import { getPhoneLookupSubject } from './get-phone-lookup-subject';
import { hasUnrecognizedHandset } from './has-unrecognized-handset';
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
  const qualifiedReference = subject
    ? parseRequestedPhoneOptions(text)
    : undefined;
  // Relaxing an option does not itself identify a phone. Keep the explicit
  // reference required for clear-only lookup subjects.
  const clearsReferencedOption =
    subject &&
    /^(?:this|that)\s+(?:in|with)\b/i.test(subject) &&
    parseRequestedPhoneOptions(subject).cleared?.length;
  return Boolean(
    subject &&
      !qualifiedReference?.storage.length &&
      !qualifiedReference?.colors.length &&
      !qualifiedReference?.conditions.length &&
      !clearsReferencedOption &&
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

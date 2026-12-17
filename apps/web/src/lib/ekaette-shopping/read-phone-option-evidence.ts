import { getPhoneLookupSubject } from '@/app/api/chat/get-phone-lookup-subject';
import { hasNegatedPhoneSelection } from '@/app/api/chat/has-negated-phone-selection';
import { isPhoneOptionExcluded } from '@/app/api/chat/is-phone-option-excluded';
import { isPhoneOptionOnlyText } from '@/app/api/chat/is-phone-option-only-text';
import { parsePhoneOptions } from '@/app/api/chat/ogabassey-phone-options';
import { omitPhoneOptions } from '@/app/api/chat/omit-phone-options';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { phoneOptionWords } from './phone-option-words';
import { requestedPhoneOptions } from './requested-phone-options';

const PREFERENCE =
  /^(?:(?:i|we)\s+(?:only\s+)?(?:want|need|prefer|would\s+(?:like|prefer))\b|(.+)\bwould\s+(?:suit\s+(?:me|us)|work\s+for\s+(?:me|us)|be\s+(?:fine|enough|ideal|best))\b)/i;

function optionGroup(value: string) {
  return value
    .replace(/\bplease\s*[.!?]*$/iu, ' ')
    .replace(
      /\bfor (?:this|that|the same|the first|the second|the former|the latter) (?:one|phone|model)\s*[.!?]*$/iu,
      ' '
    )
    .replace(
      /\b(?:only|instead|please|if available|if possible|if you have (?:it|them))\s*[.!?]*$/iu,
      ' '
    );
}
function explicitFinishes(options: string, proposed: string[]) {
  // Validate a complete group of merchant-defined alternatives together.
  // Mask longer spans first so "mystic bronze" does not also select "bronze".
  let remaining = phoneOptionWords(
    optionGroup(options.split(/\b(?:instead of|rather than)\b/i)[0])
  )
    .replace(/\bas (?:the )?(?:finish|colou?r)\b/g, ' ')
    .replace(/\bof (storage|capacity)\b/g, ' $1 ');
  const matched = new Set<string>();
  const spans = proposed
    .map((color) => ({ color, span: phoneOptionWords(color) }))
    .sort((a, b) => b.span.length - a.span.length);
  for (const { color, span } of spans) {
    if (!span.trim() || !remaining.includes(span)) continue;
    matched.add(color);
    remaining = remaining.replaceAll(span, ' | ');
  }
  if (!isPhoneOptionOnlyText(omitPhoneOptions(remaining.replaceAll('|', ' '))))
    return [];
  return proposed.filter((color) => matched.has(color));
}

// A soft recommendation is not a selection. Accept a modifier only on
// an explicit reference to the configuration, never an arbitrary subject.
export function referencedConfiguration(clause: string) {
  const subject = getPhoneLookupSubject(clause)?.value ?? clause;
  const modifier = /\b(?:in|with)\b/i.exec(subject);
  if (!modifier) return;
  const reference = phoneOptionWords(subject.slice(0, modifier.index)).trim();
  if (
    !/^(?:(?:(?:the|that|this) )?(?:same |exact |same exact )?(?:storage|capacity|size|configuration|version|option|one|phone)(?: you (?:recommended|suggested|picked|chose))?|(?:your|the) (?:pick|recommendation|suggestion)|it|that)(?: but)?$/i.test(
      reference
    )
  )
    return;
  return subject.slice(modifier.index);
}

export function readPhoneOptionEvidence(
  clause: string,
  target: ShoppingPlan['targets'][number],
  referenced = false,
  suggested = false
) {
  // A reference identifies the phone. Only accept unquoted changes from
  // a direct shopping subject consisting entirely of configuration options.
  const attached = referenced ? requestedPhoneOptions(clause) : undefined;
  const text = phoneOptionWords(clause);
  const quote = (value?: string) => {
    const phrase = phoneOptionWords(value ?? '');
    return value &&
      PREFERENCE.test(phrase.trim()) &&
      text.includes(phrase) &&
      !hasNegatedPhoneSelection(value)
      ? value
      : undefined;
  };
  // The planner may quote just the changed value or the whole request.
  // Require the finish in both the quote and the same active subject.
  // Parse in context so a clipped quote cannot hide a negation or idiom.
  const broadOptions = getPhoneLookupSubject(clause)?.value.match(
    /^(?:(?:all|any|available|the)\s+)*(?:storage\s+)?(?:sizes|capacities|options|versions|variants|configurations)\s+((?:in|with)\s+.+)$/iu
  )?.[1];
  const subjectOptions =
    referenced || suggested
      ? (referencedConfiguration(clause) ?? broadOptions)
      : undefined;
  const source = subjectOptions?.split(/\b(?:instead of|rather than)\b/iu)[0];
  const evidence = phoneOptionWords(
    target.optionEvidence?.colors ?? source ?? ''
  );
  const finishes =
    source && evidence.trim() && text.includes(evidence)
      ? explicitFinishes(source, target.colors).filter((color) =>
          evidence.includes(phoneOptionWords(color))
        )
      : [];

  // Citations identify spans, not the boundaries of the user's preference.
  // Validate the surrounding option group even if the planner quotes only
  // the finish or also includes a separate follow-up question.
  const groups = (citation?: string) => {
    const cited = phoneOptionWords(citation ?? '');
    if (!cited.trim() || !text.includes(cited)) return [];
    return clause
      .split(
        /[.!?;](?!\d)|\b(?:but\s+)?(?:only\s+)?if\s+(?:it['’]s|it is|they are)\s+|(?:,\s*|\s+(?:and|but)\s+)(?=(?:(?:i|we)\s+)?(?:prefer|want|need|would)\b)/iu
      )
      .map((part) => part.trim())
      .filter((part) => {
        const words = phoneOptionWords(part);
        return words.trim() && (cited.includes(words) || words.includes(cited));
      });
  };
  const preferred = groups(target.optionEvidence?.colors).flatMap((group) => {
    const start = group.toLowerCase().indexOf(
      target.optionEvidence?.colors
        ?.trim()
        .toLowerCase()
        .replace(/[.!?;]+$/u, '') ?? ''
    );
    const from = start > 0 && PREFERENCE.test(group.slice(start)) ? start : 0;
    if (isPhoneOptionExcluded(group.slice(0, from))) return [];
    const preference = group.slice(from);
    if (!PREFERENCE.test(preference)) return [];
    const options = preference
      .replace(PREFERENCE, '$1')
      .split(
        /(?:,\s*(?:(?:and|but)\s+)?|\s+(?:and|but)\s+)(?=(?:(?:my |our |the )?budget|please|how|what|where|when|can|could|is|are|do|does|would)\b)/i
      )[0];
    return options
      .split(/\bas (?:the )?(?:finish|colou?r)\b/i)
      .flatMap((part) => {
        const selection = part
          .trim()
          .replace(/^(?:or|and)\s+/i, '')
          .replace(PREFERENCE, '$1');
        return explicitFinishes(selection, target.colors);
      })
      .filter((color) => evidence.includes(phoneOptionWords(color)));
  });
  const citedConditions = target.optionEvidence?.conditions;
  const standaloneCondition = referenced
    ? groups(citedConditions).find(
        (part) =>
          isPhoneOptionOnlyText(
            omitPhoneOptions(part).replace(/\bonly\b/gi, ' ')
          ) &&
          !hasNegatedPhoneSelection(part) &&
          parsePhoneOptions(part).conditions.length
      )
    : undefined;
  const modifier =
    source &&
    !hasNegatedPhoneSelection(source) &&
    isPhoneOptionOnlyText(
      omitPhoneOptions(
        finishes.reduce(
          (remaining, finish) =>
            remaining.replaceAll(phoneOptionWords(finish), ' '),
          phoneOptionWords(optionGroup(source))
        )
      )
    )
      ? parsePhoneOptions(source)
      : undefined;
  const conditionQuote =
    standaloneCondition ??
    groups(citedConditions).find(
      (part) => quote(part) && parsePhoneOptions(part).conditions.length
    ) ??
    quote(citedConditions) ??
    groups(citedConditions)
      .map((part) =>
        part
          .replace(/^(?:is|are) (.+?) (?:available|in stock)$/iu, '$1')
          .replace(/^how much (?:is|for) (?:a |an |the )?/iu, '')
          .replace(/\s+(?:one|phone|version)$/iu, '')
      )
      .find(
        (part) =>
          !hasNegatedPhoneSelection(part) &&
          isPhoneOptionOnlyText(omitPhoneOptions(optionGroup(part))) &&
          parsePhoneOptions(part).conditions.length
      );
  const storage = groups(target.optionEvidence?.storage)
    .filter(
      (part) =>
        quote(part) ||
        (quote(target.optionEvidence?.storage) &&
          !hasNegatedPhoneSelection(part) &&
          !isPhoneOptionExcluded(
            part.slice(0, part.indexOf(target.optionEvidence?.storage ?? ''))
          )) ||
        (referenced &&
          !hasNegatedPhoneSelection(part) &&
          isPhoneOptionOnlyText(omitPhoneOptions(optionGroup(part))))
    )
    .flatMap(
      (part) =>
        parsePhoneOptions(part.split(/\b(?:instead of|rather than)\b/iu)[0])
          .storage
    )
    .filter((size) =>
      parsePhoneOptions(target.optionEvidence?.storage ?? '').storage.includes(
        size
      )
    );
  const conditions = conditionQuote
    ? parsePhoneOptions(
        conditionQuote.split(/\b(?:instead of|rather than)\b/iu)[0]
      ).conditions
    : [];
  return {
    storage: target.storage.filter(
      (size) =>
        modifier?.storage.includes(size) ||
        attached?.storage.includes(size) ||
        storage.includes(size)
    ),
    colors: target.colors.filter(
      (finish) =>
        attached?.colors.includes(finish) ||
        finishes.includes(finish) ||
        preferred.includes(finish)
    ),
    conditions: target.conditions.filter(
      (condition) =>
        modifier?.conditions.includes(condition) ||
        attached?.conditions.includes(condition) ||
        conditions.includes(condition)
    ),
  };
}

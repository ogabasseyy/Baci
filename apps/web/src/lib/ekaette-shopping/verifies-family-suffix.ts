import { getOgabasseyPhoneSpecTopic } from '@/app/api/chat/get-ogabassey-phone-spec-topic';
import { hasUnsupportedPhoneSelection } from '@/app/api/chat/has-unsupported-phone-selection';
import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';
import { parseRequestedPhoneOptions } from '@/app/api/chat/parse-requested-phone-options';

// The planner supplies both identifiers. Validate a shared family only for
// simple models with a distinct, independently supplied second model number.
function findSuffix(models: (string | undefined)[], remainder: string) {
  if (models.length !== 2) return false;
  const [family, firstId, ...edition] = models[0]?.split(' ') ?? [];
  const [otherFamily, secondId, ...otherEdition] = models[1]?.split(' ') ?? [];
  if (
    !family ||
    family !== otherFamily ||
    edition.length ||
    otherEdition.length ||
    !secondId ||
    !firstId ||
    secondId === firstId ||
    !Number.isInteger(Number(secondId))
  )
    return false;
  const tokens = new Intl.Segmenter('en', { granularity: 'word' }).segment(
    remainder
  );
  for (const { segment, isWordLike, index } of tokens) {
    if (isWordLike && Number.isFinite(Number(segment)))
      return segment === secondId &&
        matchOgabasseyPhoneModels([family, remainder.slice(index)].join(' '))[0]
          ?.model === models[1] &&
        /(?:\b(?:and|or|vs|versus|against)|,)\s+(?:the\s+)?$/iu.test(
          remainder.slice(0, index)
        )
        ? { start: index, end: index + segment.length }
        : false;
  }
  return false;
}

// Keep the model-adjacent finish supplied by the planner separate from
// free-form usage context when restoring an abbreviated model name.
function expandPhoneSuffix(
  model: string | undefined,
  tail: string,
  colors: string[]
) {
  const value = tail.trimStart();
  const finish = colors.length === 1 ? `in ${colors[0]}` : '';
  if (finish && value.toLowerCase().startsWith(`${finish.toLowerCase()} `)) {
    return [
      model,
      `${value.slice(0, finish.length)},`,
      value.slice(finish.length),
    ].join(' ');
  }
  return [model, value].join(' ');
}

// A planner may resolve a detached pair of identifiers under a shared
// family. Require the family and both identifiers in the shopper’s text.
// Only expand a terminal pair, so units or editions cannot be dropped.
function expandDetachedPair(models: (string | undefined)[], text: string) {
  const [family, firstId] = models[0]?.split(' ') ?? [];
  if (!family || !firstId || !Number.isInteger(Number(firstId))) return;
  const words = Array.from(
    new Intl.Segmenter('en', { granularity: 'word' }).segment(text)
  ).filter((t) => t.isWordLike);
  // Anchor the two numeric identifiers to their source spans, independently
  // of the number of words between them. Keep the entire gap for validation.
  const ids = words.filter((t) => Number.isInteger(Number(t.segment)));
  const first = ids.at(-2);
  if (first?.segment !== firstId) return;
  const anchors = words.filter(
    (t) => t.index < first.index && t.segment.toLowerCase() === family
  );
  if (anchors.length !== 1) return;
  const [anchor] = anchors;
  const afterFamily = text
    .slice(anchor.index + anchor.segment.length, first.index)
    .trimStart();
  const prefix = text.slice(0, first.index);
  if (
    hasUnsupportedPhoneSelection(
      prefix,
      getOgabasseyPhoneSpecTopic(prefix) ?? undefined
    ) ||
    /\b(?:pro|max|plus|mini|se|ultra|air|lite|fold|flip|xl|fe)\b/iu.test(
      afterFamily
    )
  )
    return;
  if (!/[,?:]\s*(?:the\s+)?$/iu.test(prefix)) return;
  const tail = text.slice(first.index + firstId.length);
  const second = findSuffix(models, tail);
  if (
    !second ||
    !/^\s*(?:and|or|vs|versus|against|,)\s+(?:the\s+)?$/iu.test(
      tail.slice(0, second.start)
    ) ||
    !/^[?.!\s]*$/u.test(tail.slice(second.end))
  )
    return;
  // Reattach the options attached to the shared family, then let
  // the ordinary per-model option checks inspect both complete operands.
  const before = parseRequestedPhoneOptions(
    text.slice(0, anchor.index) + models[0]
  );
  const modifiers = afterFamily
    .replace(/[,?:]\s*(?:the\s+)?$/iu, '')
    .split(/\b(?:would|should|do|can|could)\s+(?:you|i|we)\b/iu)
    .flatMap((part) => {
      const modifier = (
        part.split(/\b(?:if\s+)?(?:i|we)\s+(?:need|want|prefer)\s+/iu).at(-1) ??
        ''
      )
        .trim()
        .replace(/^(?:has|offers)\s+/iu, '')
        .split(/\b(?:has|takes|offers)\b/iu)[0]
        .trim()
        .replace(/^(?:buy|get|choose|recommend|pick|order)\s+/iu, '');
      return modifier
        ? [parseRequestedPhoneOptions([models[0], modifier].join(' '))]
        : [];
    });
  const groups = [before, ...modifiers];
  const conditions = new Set(groups.flatMap((g) => g.conditions));
  const colors = new Set(groups.flatMap((g) => g.colors));
  const storage = new Set(groups.flatMap((g) => g.storage));
  const shared = [
    ...[...conditions].map((c) => c.replace('_', ' ')),
    ...colors,
    ...[...storage].map((gb) => `${gb} GB`),
    '',
  ].join(' ');
  return [
    shared,
    models[0],
    tail.slice(0, second.start),
    shared,
    models[1],
    tail.slice(second.end),
  ].join('');
}

export function verifiesFamilySuffix(
  models: (string | undefined)[],
  text: string,
  colors: string[] = []
) {
  const named = matchOgabasseyPhoneModels(text);
  if (!named.length) return expandDetachedPair(models, text);
  if (named.length !== 1 || named[0].model !== models[0] || !models[1])
    return undefined;
  const offset = named[0].end;
  const suffix = findSuffix(models, text.slice(offset));
  if (!suffix) return undefined;
  return (
    text.slice(0, offset + suffix.start) +
    expandPhoneSuffix(models[1], text.slice(offset + suffix.end), colors)
  );
}

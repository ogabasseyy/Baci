import { matchOgabasseyPhoneModels } from '@/app/api/chat/match-ogabassey-phone-models';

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
        /(?:\b(?:and|or|vs|versus|against)|,)\s+$/iu.test(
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
  // A repeated qualifier on the two numeric identifiers is part of
  // the identifier boundary. Never accept a trailing unit or edition.
  const qualifier = words.at(-2);
  const parallel =
    words.length >= 6 &&
    qualifier &&
    words.at(-5)?.segment === qualifier.segment &&
    !Number.isFinite(Number(qualifier.segment));
  const first = words.at(parallel ? -4 : -3);
  if (
    first?.segment !== firstId ||
    !words
      .slice(0, -3)
      .some((t) => t.segment.toLowerCase() === family.toLowerCase())
  )
    return;
  const prefix = text.slice(0, parallel ? words.at(-5)?.index : first.index);
  if (!/[,?:]\s*$/u.test(prefix)) return;
  const offset = first.index + firstId.length;
  const tail = parallel
    ? text.slice(offset, qualifier.index) +
      text.slice(qualifier.index + qualifier.segment.length)
    : text.slice(offset);
  const second = findSuffix(models, tail);
  if (!second || !/^[?.!\s]*$/u.test(tail.slice(second.end))) return;
  return [
    prefix,
    models[0],
    tail.slice(0, second.start),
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

// Restore a shared model family before privacy projection. The same validator
// checks the planner's identifiers later, after the catalog has been queried.
export function expandVerifiedFamily(text: string) {
  const matches = matchOgabasseyPhoneModels(text);
  if (matches.length !== 1) return text;
  const [first] = matches;
  const [family, id, ...edition] = first.model.split(' ');
  if (edition.length || !/^\d{1,2}$/u.test(id)) return text;
  const suffix = /^\s*(?:and|or|vs|versus|against|,)\s+(\d{1,2})\b/iu.exec(
    text.slice(first.end)
  )?.[1];
  if (!suffix) return text;
  return (
    verifiesFamilySuffix([first.model, `${family} ${suffix}`], text) ?? text
  );
}

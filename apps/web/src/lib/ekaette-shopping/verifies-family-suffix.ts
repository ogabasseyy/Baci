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

export function verifiesFamilySuffix(
  models: (string | undefined)[],
  text: string,
  colors: string[] = []
) {
  const named = matchOgabasseyPhoneModels(text);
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

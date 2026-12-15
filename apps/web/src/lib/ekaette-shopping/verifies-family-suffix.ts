// The planner supplies both identifiers. Validate a shared family only for
// simple models with a distinct, independently supplied second model number.
export function verifiesFamilySuffix(
  models: (string | undefined)[],
  remainder: string
) {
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
  for (const { segment, isWordLike } of tokens) {
    if (isWordLike && Number.isFinite(Number(segment)))
      return segment === secondId;
  }
  return false;
}

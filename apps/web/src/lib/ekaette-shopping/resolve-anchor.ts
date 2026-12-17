export type Anchor = 'named' | 'saved' | 'focus' | 'recommendation';
export function resolveAnchor(
  { anchor, reference }: { anchor: Anchor; reference?: number },
  prior?: {
    targets: readonly unknown[];
    focusedIndex?: number;
    suggestion?: { index: number };
  }
) {
  if (anchor === 'named') return reference === undefined ? undefined : null;
  if (!prior) return null;
  const index =
    anchor === 'recommendation'
      ? prior.suggestion?.index
      : anchor === 'focus'
        ? prior.focusedIndex
        : (reference ?? (prior.targets.length === 1 ? 0 : undefined));
  if (
    index === undefined ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= prior.targets.length ||
    (reference !== undefined && reference !== index)
  )
    return null;
  return index;
}

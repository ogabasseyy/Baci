// No transcript, provider, channel, or catalogue I/O belongs in this module.
// The connector supplies allowed dimensions and the caller supplies scoped state.
type Value = string | number;
type Choices = Record<string, readonly Value[]>;
type Axes = Record<string, readonly Value[] | null>;
type Edit = {
  axes: Axes;
  previous: Choices;
  set?: Choices;
  clear?: readonly string[];
  exclude?: Choices;
  temporary?: Choices;
};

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

// null means an open domain, e.g. a merchant's own finish names. Only a
// connector with a complete closed domain may turn exclusions into a filter.
export function applyChoice(input: Edit) {
  const {
    axes,
    previous,
    set = {},
    clear = [],
    exclude = {},
    temporary = {},
  } = input;
  const keys = Object.keys(axes);
  if (
    [
      ...clear,
      ...[previous, set, exclude, temporary].flatMap((group) =>
        Object.keys(group)
      ),
    ].some((key) => !keys.includes(key))
  )
    return null;
  const saved: Record<string, Value[]> = {};
  const query: Record<string, Value[]> = {};
  for (const key of keys) {
    const domain = axes[key];
    const read = (values: Choices) =>
      Object.hasOwn(values, key) ? values[key] : [];
    const old = read(previous);
    const next = read(set);
    const removed = read(exclude);
    const proposed = read(temporary);
    if (
      domain &&
      [old, next, removed, proposed].some((list) =>
        list.some((value) => !domain.includes(value))
      )
    )
      return null;
    const reset = clear.includes(key);
    if (reset && (next.length || removed.length)) return null;
    let values = reset ? [] : next.length ? next : old;
    if (removed.length) {
      if (!domain || next.some((value) => removed.includes(value))) return null;
      values = (values.length ? values : domain).filter(
        (value) => !removed.includes(value)
      );
      if (!values.length) return null;
    }
    const reuse =
      proposed.length &&
      !reset &&
      !next.length &&
      !removed.length &&
      (!values.length || proposed.every((v) => values.includes(v)));
    saved[key] = [...new Set(values)];
    query[key] = reuse ? [...new Set(proposed)] : [...saved[key]];
  }
  return { saved, query };
}

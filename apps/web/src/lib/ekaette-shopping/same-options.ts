export function sameOptions(
  first: readonly (string | number)[],
  second: readonly (string | number)[]
) {
  return (
    first.length === second.length &&
    first.every((value) => second.includes(value)) &&
    second.every((value) => first.includes(value))
  );
}

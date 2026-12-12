const BASE_FINISH =
  /^(?:black|white|silver|gold|green|yellow|purple|blue|red|pink|gray|orange|teal|bronze|cream|coral|burgundy|lavender|graphite|mint|lilac)$/;

function normalizeFinish(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/\bgrey\b/g, 'gray');
}

export function matchesPhoneFinish(offered: string, requested: string) {
  const finish = normalizeFinish(offered);
  const choice = normalizeFinish(requested);
  return (
    finish === choice ||
    (BASE_FINISH.test(choice) && finish.split(/[\s\p{Pd}]+/u).includes(choice))
  );
}

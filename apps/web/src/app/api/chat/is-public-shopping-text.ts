// Data minimisation for the initial phone pilot. This set controls which
// vocabulary may leave Baci. Common words can still be names. It never selects an SKU, intent or response.
// Other language stays with Baci's full conversational assistant.
const finishes = `black white red yellow green
pink purple blue silver gold midnight starlight graphite titanium natural desert deep
space gray grey light dark orange coral lavender mint`;
const publicWords = new Set(
  `
a about actually again all also am an and any are as at be between both but by can
could current currently do does for from get give got had has have hello hey hi how i
if in instead into is it its just like look looking me more much my need no not now of
on only or other please pls right same see show should so still tell than that the them
these they this those to too want was we what when which why will with would you your
abeg dey e na una wetin
tecno infinix xiaomi redmi oppo huawei nokia laptops tablets smartphones android want
apple iphone iphones samsung galaxy google pixel phones phone smartphone smartphones
ipad tablet macbook laptop airpods charger case watch plus max pro se mini ultra fold
s fe x xr xs series version model models edition regular base exact one ones first
second original choice last previous selected selection option options configuration
variant change switch different vs versus compare difference differences better best
recommend pick choose buy buying under below over budget cheapest cheaper affordable
price prices pricing costs cost starts naira ngn stock available availability sold out
online listed brand new used condition open box uk refurbished storage capacity space
ram gb tb sim dual esim colour colours color colors finish ${finishes} camera cameras photo photos video
battery health screen display performance gaming flags check avoid advice downsides
`
    .trim()
    .split(/\s+/)
);
const galaxyModel = /^(?:s|a|m|f)\d{1,2}(?:s|e|fe)?$/;
const number = /^(?:\d{1,2}|16|32|64|128|256|512|1024)(?:gb|tb|s|th)?$/;
const catalogueNames = new Set(
  'Apple Samsung Galaxy Google Pixel Infinix Xiaomi Redmi Oppo Huawei Nokia Tecno Watch'.split(
    ' '
  )
);
// This check concerns ambiguous product names only. The recovery
// path already validates numeric context and never uses pilot vocabulary.
function isUnambiguousProductText(text: string) {
  // Exempt known brand pairs, never a lone brand next to an unknown
  // capitalised word. Lookahead checks overlapping pairs in longer names.
  // Protect recognised model phrases as a unit before checking for names.
  const labels = text
    .replace(/\biPhone (\d{1,2}) Pro Max\b/giu, 'iphone $1 pro max')
    .replace(/\bApple Watch Series (\d{1,2})\b/giu, 'apple watch series $1');
  const pairs = labels.matchAll(
    /\b([A-Z][a-z]+)[\s.,?!'-]+(?=([A-Z][a-z]+)\b)/gu
  );
  for (const [, first, second] of pairs) {
    if (!catalogueNames.has(first) || !catalogueNames.has(second)) return false;
  }
  const value = text.toLowerCase().trim();
  if (!value || /[^a-z0-9\s.,?!'’-]/u.test(value)) return false;
  // A model suffix outside a model reference can be a personal name.
  // Keep ambiguous fragments local even if their component terms are public.
  const tokens = value.split(/[\s.,?!'-]+/).filter(Boolean);
  if (
    tokens.some(
      (token, index) =>
        token === 'max' && !/^(?:pro|xs|\d{1,2})$/.test(tokens[index - 1] ?? '')
    )
  )
    return false;
  return true;
}
export function isPublicShoppingText(
  text: string,
  additional?: ReadonlySet<string>
): boolean {
  if (!isUnambiguousProductText(text)) return false;
  const value = text
    .toLowerCase()
    .trim()
    .replace(/[’]/g, "'")
    .replace(/\bi'm\b/g, 'i am')
    .replace(/\b(don't|doesn't|can't|isn't|aren't)\b/g, 'not')
    .replace(/\b(what|it|that|how|which|there)'s\b/g, '$1 is')
    .replace(/\b(i|we|you|they)'(?:d|ll|ve|re)\b/g, '$1');
  if (
    !value ||
    /\bwill\b(?!\s+(?:i|it|you|they|this|that|the|a|an)\b)/u.test(value) ||
    // An introduction can contain a name even if typed entirely in lowercase.
    /\bi[\s.,?!'-]+am\b(?!\s+looking\s+for\b)/u.test(value) ||
    // Keep possible recipients local, including names made up of common
    // words. Only forward explicit catalogue use cases after "for".
    Array.from(value.matchAll(/\bfor[\s.,?!'-]+([a-z]+)/gu)).some(
      ([, subject]) =>
        !/^(?:photos?|gaming|videos?|an?|the|iphone|phones?|laptops?)$/.test(
          subject
        ) && !additional?.has(subject)
    ) ||
    /\b(?:to|at|from|by)[\s.,?!'-]+(?!(?:buy|choose|pick|avoid|look|check|get|see|the|an?)\b)[a-z]/u.test(
      value
    ) ||
    // Check the complete digit run before discounting labelled capacities.
    // Never hide a split phone number behind a trailing storage unit.
    /\d(?:[\s.,?!'-]*\d){8}/u.test(value) ||
    value
      .replace(/\b(?:16|32|64|128|256|512|1024)\s*gb\b|\b[1248]\s*tb\b/gu, '')
      .replace(/\D/g, '').length > 8
  )
    return false;
  const tokens = value.split(/[\s.,?!'-]+/).filter(Boolean);
  const galaxy = /\b(?:samsung|galaxy)\b/u.test(value);
  return tokens.every(
    (token) =>
      !token ||
      publicWords.has(token) ||
      additional?.has(token) ||
      number.test(token) ||
      (galaxy && galaxyModel.test(token))
  );
}

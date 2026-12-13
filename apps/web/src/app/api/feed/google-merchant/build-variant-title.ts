import { FEED_CONSTANTS } from './feed-constants';

const titleKeys = [
  'color',
  'storage',
  'size',
  'screen_size',
  'connectivity',
  'sim_type',
  'platform',
  'ram',
  'processor',
  'gpu',
  'graphics',
];
const excludedKeys = new Set([
  'gtin',
  'mpn',
  'colorhex',
  'pn',
  'manufacturerpartnumber',
  'availabilitynote',
  'sourcenote',
  'warranty',
]);

const embeddedSpecs = new Set([
  'storage',
  'ram',
  'platform',
  'connectivity',
  'model',
  'bundle',
  'processor',
  'graphics',
  'gpu',
]);

// Compare complete tokens so 8GB remains visible alongside 128GB.
function tokens(text: string) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+.]+/gu, ' ')
    .trim();
}

function titleValue(key: string, value: string) {
  if (key === 'processor' && /\bryzen\b/i.test(value)) {
    // Some imported AMD model names carry an Intel generation annotation.
    return value.replace(/(?:\{\d+th gen\}|, \d+th gen)$/i, '').trim();
  }
  return value;
}

export function buildVariantTitle(
  name: string,
  attributes: Record<string, string | number>,
  condition: string
) {
  const suffix = ` - ${condition}`;
  const budget = FEED_CONSTANTS.TITLE_MAX_LENGTH - suffix.length;
  if (name.length > budget) {
    const prefix = name.slice(0, budget - 3).replace(/[\uD800-\uDBFF]$/, '');
    return `${prefix.trimEnd()}...${suffix}`;
  }
  let result = name;
  const nameTokens = ` ${tokens(name)} `;
  const seen = new Set<string>();
  const extra = Object.keys(attributes)
    .filter((key) => !titleKeys.includes(key))
    .sort();
  for (const key of [...titleKeys, ...extra]) {
    const raw = attributes[key];
    if (typeof raw !== 'string' || excludedKeys.has(key.replaceAll('_', '')))
      continue;
    const value = titleValue(key, raw);
    const part = tokens(value);
    if (!value || seen.has(value.toLowerCase())) continue;
    if (embeddedSpecs.has(key) && part && nameTokens.includes(` ${part} `))
      continue;
    const candidate = `${result} - ${value}`;
    if (candidate.length > budget) continue;
    seen.add(value.toLowerCase());
    result = candidate;
  }
  return result + suffix;
}

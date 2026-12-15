import { touchDisplayPattern } from '@/config/variant-description';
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
  'devicetype',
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

function titleValue(key: string, value: string, name: string) {
  if (key === 'processor' && value.startsWith(name)) {
    const cpu = value.split(' – ')[1]?.split(', base ')[0];
    if (cpu && /^(Intel|AMD) /i.test(cpu)) return cpu;
  }
  if (key === 'processor' && /\bryzen\b/i.test(value)) {
    // Some imported AMD model names carry an Intel generation annotation.
    return value.replace(/(?:\{\d+th gen\}|, \d+th gen)$/i, '').trim();
  }
  return value;
}

export function buildVariantTitle(
  name: string,
  attributes: Record<string, string | number>,
  condition: string,
  options?: { display: boolean; warranty: boolean }
) {
  const ukUsed =
    condition === 'Used' &&
    typeof attributes.condition_detail === 'string' &&
    /^uk used$/i.test(attributes.condition_detail);
  const suffix = ukUsed ? ' - UK Used' : ` - ${condition}`;
  const budget = FEED_CONSTANTS.TITLE_MAX_LENGTH - suffix.length;
  if (name.length > budget) {
    const prefix = name.slice(0, budget - 3).replace(/[\uD800-\uDBFF]$/, '');
    return `${prefix.trimEnd()}...${suffix}`;
  }
  let result = name;
  const nameTokens = ` ${tokens(name)} `;
  const seen = new Set<string>();
  // Reserve space for a varying laptop option before lengthy finish and GPU details.
  const priority: string[] = [];
  if (
    options?.display &&
    typeof attributes.display === 'string' &&
    touchDisplayPattern.test(attributes.display)
  ) {
    const detail = attributes.display_type;
    const label = attributes.display;
    // Some laptop pickers repeat a shorter label for the same display.
    if (
      typeof detail === 'string' &&
      name.length + ' - '.length + detail.length <= budget &&
      /^(non-touch|touchscreen)$/i.test(label) &&
      touchDisplayPattern.test(detail) &&
      ` ${tokens(detail)} `.includes(` ${tokens(label)} `) &&
      !(/non[- ]touch/i.test(detail) && /^touch/i.test(label))
    ) {
      priority.push('display_type');
    } else priority.push('display');
  }
  const years =
    options?.warranty && typeof attributes.warranty === 'string'
      ? attributes.warranty.match(/^([1-5])-year$/i)?.[1]
      : undefined;
  if (years) priority.push('warranty');
  const extra = Object.keys(attributes)
    .filter((key) => !titleKeys.includes(key) && !priority.includes(key))
    .sort();
  for (const key of [...priority, ...titleKeys, ...extra]) {
    if (key === 'display' && priority.includes('display_type')) continue;
    const raw =
      key === 'warranty' && years ? `${years}-year warranty` : attributes[key];
    if (
      typeof raw !== 'string' ||
      (excludedKeys.has(key.replaceAll('_', '')) &&
        !(key === 'warranty' && years))
    )
      continue;
    if (key === 'condition_detail' && ukUsed) continue;
    if (
      key === 'screen_size' &&
      /^\d+(?:\.\d+)?$/.test(raw) &&
      typeof attributes.display === 'string' &&
      attributes.display.startsWith(`${raw}-inch`)
    )
      continue;
    const value = titleValue(key, raw, name);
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

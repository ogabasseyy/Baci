import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';
import { readBatteryHealthIntent } from './read-battery-health-intent';

const SPEC_TOPICS: readonly [RegExp, EkaetteProductSpecResult['topic']][] = [
  [
    /\b(?:camera|photography|better photos|for photos|video recording|selfie)\b/i,
    'camera specifications',
  ],
  [
    /\b(?:battery(?![ -]+health\b)|charging\s+(?:speed|rate|power|wattage|time)|(?:wired|wireless|fast|rapid)\s+charging|charg(?:e|es|ing)\s+(?:faster|without\s+(?:(?:a|the)\s+)?cable))\b/i,
    'battery and charging specifications',
  ],
  [
    /\b(?:gaming|performance|processor|chipset|ram|memory(?!\s+cards?\b))\b/i,
    'processor and memory specifications',
  ],
  [
    /\b(?:memory\s+cards?|micro[ -]?sd|sd\s+cards?|expandable\s+storage)\b/i,
    'expandable storage support',
  ],
  [/\b(?:display|screen|refresh rate)\b/i, 'display specifications'],
  [/\b(?:e.?sim|dual.sim|physical sim)\b/i, 'SIM and eSIM support'],
  [/\b(?:waterproof|water.resistan\w*)\b/i, 'water resistance rating'],
  [
    /\b(?:supports?\s+[45]g|[45]g\s+(?:support|compatibility))\b/i,
    'key technical specifications',
  ],
];

export function getOgabasseyPhoneSpecTopic(
  text: string
): EkaetteProductSpecResult['topic'] | null | undefined {
  if (
    readBatteryHealthIntent(text) === 'question' ||
    /\b(?:reverse(?:[ -]+wireless)?[ -]+charging|red[ -]+flags?|downsides?|drawbacks?)\b/i.test(
      text
    )
  )
    return null;
  const matches = SPEC_TOPICS.filter(([pattern]) => pattern.test(text));
  if (matches.length > 1) return null;
  if (matches.length === 1) return matches[0][1];
  if (/\b(?:features|specifications|specs|[45]g)\b/i.test(text))
    return 'key technical specifications';
}

import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';

export function getOgabasseyPhoneSpecTopic(
  text: string
): EkaetteProductSpecResult['topic'] | undefined {
  if (
    /\b(?:camera|photography|better photos|for photos|video recording|selfie)\b/i.test(
      text
    )
  )
    return 'camera specifications';
  if (/\b(?:battery|battery life)\b/i.test(text))
    return 'battery and charging specifications';
  if (/\b(?:gaming|performance|processor|chipset|ram|memory)\b/i.test(text))
    return 'processor and memory specifications';
  if (/\b(?:display|screen|refresh rate)\b/i.test(text))
    return 'display specifications';
  if (/\b(?:e.?sim|dual.sim|physical sim)\b/i.test(text))
    return 'SIM and eSIM support';
  if (/\b(?:waterproof|water.resistan\w*)\b/i.test(text))
    return 'water resistance rating';
  if (/\b(?:features|specifications|specs|5g|4g)\b/i.test(text))
    return 'key technical specifications';
}

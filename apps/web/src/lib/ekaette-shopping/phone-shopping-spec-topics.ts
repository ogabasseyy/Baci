import type { EkaetteProductSpecResult } from '@/ai/ekaette-product-research';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';

// A verified capability is more specific than a ranking preference. Only
// the approved research vocabulary is sent to the manufacturer connector.
export const capabilityTopics = {
  nfc: 'wireless connectivity',
  bluetooth: 'wireless connectivity',
  wifi: 'wireless connectivity',
  cellular_5g: 'wireless connectivity',
  wireless_charging: 'battery and charging specifications',
  fast_charging: 'battery and charging specifications',
  usb_c: 'ports and connectors',
} as const satisfies Record<
  NonNullable<ShoppingPlan['technicalTopic']>,
  EkaetteProductSpecResult['topic']
>;
export const phoneShoppingSpecTopics = {
  camera: 'camera specifications',
  battery: 'battery and charging specifications',
  performance: 'processor and memory specifications',
  expandable_storage: 'expandable storage support',
  display: 'display specifications',
  sim: 'SIM and eSIM support',
  water_resistance: 'water resistance rating',
  specs: 'key technical specifications',
} as const;

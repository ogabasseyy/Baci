import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';

// Only fixed public topics leave the store for manufacturer search.
const focusBriefs = {
  motion:
    'optical stabilisation, subject motion, low-light capture and their limitations',
  video: 'video stabilisation, recording modes, frame rates and limitations',
  optics: 'lens coverage, optical zoom, aperture and sensor differences',
  endurance: 'rated runtime, testing conditions and charging limitations',
  sustained: 'processor, graphics, sustained workloads and thermal limitations',
  screen: 'refresh rate, brightness and display technology',
  compatibility: 'regional compatibility, supported standards and limitations',
};
// Fetch the same dimensions for both candidates during the initial
// recommendation. General summaries otherwise tend to omit distinctions.
const topicDimensions = new Map([
  [
    'camera specifications',
    'specific stabilisation mechanism, image processing generation, aperture and distinctive recording modes',
  ],
  ['display specifications', focusBriefs.screen],
  ['battery and charging specifications', focusBriefs.endurance],
  ['processor and memory specifications', focusBriefs.sustained],
  ['SIM and eSIM support', focusBriefs.compatibility],
]);
export function technicalResearchBrief(
  topic: string,
  focus: ShoppingPlan['researchFocus']
) {
  const dimensions = focus ? focusBriefs[focus] : topicDimensions.get(topic);
  return dimensions ? `${topic} focusing on ${dimensions}` : topic;
}

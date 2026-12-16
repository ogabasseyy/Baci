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
export function technicalResearchBrief(
  topic: string,
  focus: ShoppingPlan['researchFocus']
) {
  return focus ? `${topic} focusing on ${focusBriefs[focus]}` : topic;
}

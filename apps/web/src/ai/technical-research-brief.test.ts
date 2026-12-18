import { expect, it } from 'vitest';
import { ekaetteSpecTopics } from '@/schemas/chat-auto-reply';
import { shoppingPlanSchema } from '@/schemas/ekaette-shopping-plan';
import { technicalResearchBrief } from './technical-research-brief';

it.each(
  ekaetteSpecTopics
)('preserves the public topic %s without an inferred focus', (topic) => {
  expect(technicalResearchBrief(topic, undefined)).toContain(topic);
});

const keywords = {
  motion: 'subject motion',
  video: 'frame rates',
  optics: 'optical zoom',
  endurance: 'rated runtime',
  sustained: 'thermal limitations',
  screen: 'brightness',
  compatibility: 'supported standards',
};

it('gives every planner focus its own distinct research question within the requested topic', () => {
  const topic = 'key technical specifications';
  const focuses = shoppingPlanSchema.shape.researchFocus.unwrap().options;
  const briefs = focuses.map((focus) => {
    const brief = technicalResearchBrief(topic, focus);
    expect(brief).toContain(topic);
    expect(brief).toContain(keywords[focus]);
    return brief;
  });
  expect(new Set(briefs).size).toBe(focuses.length);
});

it('narrows public research with a fixed technical focus independent of shopper data', () => {
  expect(technicalResearchBrief('camera specifications', 'motion')).toContain(
    'stabilisation'
  );
  expect(technicalResearchBrief('camera specifications', undefined)).not.toBe(
    technicalResearchBrief('camera specifications', 'motion')
  );
});

it('asks for comparable evidence even when the initial decision has no narrow focus', () => {
  const brief = technicalResearchBrief('camera specifications', undefined);
  expect(brief).toContain('stabilisation');
  expect(brief).toContain('recording modes');
  expect(technicalResearchBrief('display specifications', undefined)).toContain(
    'refresh rate'
  );
});

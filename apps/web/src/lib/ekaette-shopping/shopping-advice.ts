import { z } from 'zod';
import { technicalTopic } from '@/schemas/ekaette-technical-topic';
export const advice = z.strictObject({
  topic: technicalTopic.optional(),
  categoryGoal: z.literal(true).optional(),
  action: z.enum([
    'handoff',
    'price',
    'stock',
    'technical',
    'compare',
    'recommend',
    'explain',
    'inspection',
    'preference',
  ]),
  priority: z
    .enum([
      'battery',
      'camera',
      'performance',
      'value',
      'storage',
      'display',
      'sim',
      'water_resistance',
      'expandable_storage',
    ])
    .nullable(),
  subject: z.enum(['first', 'second', 'original', 'recommendation']).nullable(),
});
export type Advice = z.infer<typeof advice>;

export const featureQuestion =
  'Which feature should I check? Please give the product and the exact feature so I can verify it.';

// A technical operation alone gives a recovery model no question to answer.
export function missingFeature(
  input:
    | { action?: string; topic?: string; priority?: string | null }
    | undefined
) {
  return input?.action === 'technical' && !input.topic && !input.priority;
}

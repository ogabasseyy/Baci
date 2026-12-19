import { z } from 'zod';
export const advice = z.strictObject({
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

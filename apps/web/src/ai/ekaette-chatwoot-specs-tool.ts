import 'server-only';

import { tool } from 'ai';
import { z } from 'zod';
import type { ChatProductResult } from '@/ai/chat-product-result';
import {
  type EkaetteProductSpecResult,
  researchEkaetteProductSpecs,
} from '@/ai/ekaette-product-research';
import {
  type ChatSpecHighlight,
  ekaetteSpecTopics,
} from '@/schemas/chat-auto-reply';

export const MAX_EKAETTE_SPEC_HIGHLIGHTS = 3;

export function createManufacturerSpecsTool(input: {
  modelId: string;
  discoveredProducts: ReadonlyMap<string, ChatProductResult>;
  specHighlights: ChatSpecHighlight[];
}) {
  return tool({
    description:
      'Look up official manufacturer technical specifications for 1 to 3 catalog products (supports single-product spec questions and multi-product spec comparisons). Uses only official brand domains.',
    inputSchema: z.object({
      productSlugs: z
        .array(z.string().trim().min(1).max(160))
        .min(1)
        .max(3)
        .describe('1 to 3 exact catalog product slugs to research'),
      topic: z
        .enum(ekaetteSpecTopics)
        .describe('The technical specification topic to verify'),
    }),
    execute: async ({ productSlugs, topic }) => {
      const uniqueSlugs = [...new Set(productSlugs)].slice(0, 3);
      const targets = uniqueSlugs
        .map((slug) => input.discoveredProducts.get(slug.toLowerCase()))
        .filter((p): p is ChatProductResult => Boolean(p));
      if (targets.length === 0) {
        return {
          specs: [],
          note: 'Search the catalog first so only verified store products are researched.',
        };
      }
      const results = await Promise.all(
        targets.map((product) =>
          researchEkaetteProductSpecs({
            model: input.modelId,
            topic,
            product,
          })
        )
      );
      const verified = results.filter(
        (item): item is EkaetteProductSpecResult => item !== null
      );
      for (const spec of verified) {
        if (input.specHighlights.length >= MAX_EKAETTE_SPEC_HIGHLIGHTS) break;
        if (
          !input.specHighlights.some(
            (existing) =>
              existing.productName === spec.productName &&
              existing.topic === spec.topic
          )
        ) {
          input.specHighlights.push(spec);
        }
      }
      return { specs: verified };
    },
  });
}

import { storefrontAgentUiContract } from '@baci/shared/contracts/storefront-agent-ui';
import { z } from 'zod';

export const shoppingReplyEnvelope = z.object({
  text: storefrontAgentUiContract.responseSchema.shape.text,
  version: z.unknown(),
  events: z.unknown(),
});

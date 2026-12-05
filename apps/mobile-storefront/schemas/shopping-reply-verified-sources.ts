import { z } from 'zod';
import { isVerifiedChatSource } from '@/lib/is-verified-chat-source';

export const verifiedSourcesSchema = z
  .array(z.string().max(240).refine(isVerifiedChatSource))
  .min(1)
  .max(2);

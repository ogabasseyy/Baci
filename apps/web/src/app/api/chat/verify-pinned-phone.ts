import type { ChatProductResult } from '@/ai/chat-product-result';
import { isMatchingPhoneListing } from './is-matching-phone-listing';
import { scorePhoneListing } from './score-phone-listing';

export async function verifyPinnedPhone(
  id: string | undefined,
  model: string,
  selection: Parameters<typeof scorePhoneListing>[1],
  findProduct?: (id: string) => Promise<ChatProductResult | null>
) {
  const pinned = id && (await findProduct?.(id).catch(() => null));
  return pinned &&
    pinned.id === id &&
    isMatchingPhoneListing(pinned, model) &&
    scorePhoneListing(pinned, selection) !== null
    ? pinned
    : undefined;
}

import type { ChatProductResult } from '@/ai/chat-product-result';
import { WIFI_ONLY_PHONE_NAME } from '@/config/wifi-only-phone-name-pattern';
import { UUID_PATTERN } from '@/lib/chatwoot/product-card-uuid-pattern';
import { ACCESSORY_SIGNAL } from './fast-catalog-language';
import { isOgabasseyPhonePart } from './is-ogabassey-phone-part';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { matchesPhoneModel } from './matches-phone-model';

export function isMatchingPhoneListing(
  candidate: ChatProductResult,
  model: string
) {
  const mentions = matchOgabasseyPhoneModels(candidate.name);
  return (
    (candidate.slug || UUID_PATTERN.test(candidate.id)) &&
    mentions.length > 0 &&
    mentions.every(({ model: listed }) => matchesPhoneModel(listed, model)) &&
    !WIFI_ONLY_PHONE_NAME.test(candidate.name) &&
    !/\b(?:parts?|repairs?|accessor\w*)\b/i.test(candidate.category ?? '') &&
    !ACCESSORY_SIGNAL.test(candidate.name) &&
    !isOgabasseyPhonePart(candidate.name, mentions[0].end)
  );
}

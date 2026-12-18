import { getCustomerSavingsApiClient } from '@/lib/customer-savings-api';
import {
  SANTA_SAVINGS_API_PATH,
  santaLetterReceiptSchema,
} from '@/schemas/santa-savings';

export async function submitSantaLetter(
  identity: {
    merchantId?: string | null;
    merchantSlug: string;
    userId: string;
  },
  body: { letter: string; goodDeed?: string }
) {
  return santaLetterReceiptSchema.parse(
    await getCustomerSavingsApiClient().fetchJson({
      body,
      expectedUserId: identity.userId,
      includeCsrf: true,
      method: 'POST',
      path: SANTA_SAVINGS_API_PATH,
      query: {
        merchantId: identity.merchantId ?? undefined,
        merchantSlug: identity.merchantSlug,
      },
    })
  );
}

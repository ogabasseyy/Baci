import { RecordableCheckout } from '@/components/analytics/recordable-checkout';
import {
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import { logger } from '@/lib/logger';
import { shouldRecordCheckout } from '@/lib/posthog/should-record-checkout';
import { isDomainIdentifier } from '@/lib/validation';

async function resolveMerchantId(slug: string): Promise<string | undefined> {
  try {
    const merchant = isDomainIdentifier(slug)
      ? await getCachedMerchantByDomain(slug)
      : await getCachedMerchant(slug);
    return merchant?.id;
  } catch (error) {
    // Recording is optional: a failed lookup must never break checkout.
    logger.warn({ error, message: 'Checkout recording gate lookup failed.' });
    return undefined;
  }
}

export async function CheckoutRecordingGate({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  return shouldRecordCheckout(await resolveMerchantId(slug)) ? (
    <RecordableCheckout />
  ) : null;
}

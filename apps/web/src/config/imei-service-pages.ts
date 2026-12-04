import type { ImeiServiceTierKey } from '@baci/shared/imei';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { IMEI_SERVICE_LINKS } from './imei-service-links';
import { OGABASSEY_TEMPLATE_ID } from './templates';

export const IMEI_SERVICE_PAGES = [
  {
    slug: 'sim-lock',
    tier: IMEI_SERVICE_LINKS['sim-lock'],
    title: 'iPhone SIM Lock Check',
    description:
      'Check whether an iPhone is locked to a carrier before buying it or switching SIMs.',
    result:
      'The report looks up the iPhone model and SIM lock status. An unlocked result means the phone is not restricted to a single carrier. Check band support and eSIM compatibility separately if you plan to switch networks.',
    limitation:
      'This check does not unlock the iPhone or verify its lost or stolen status.',
  },
  {
    slug: 'blacklist',
    tier: IMEI_SERVICE_LINKS.blacklist,
    title: 'Phone IMEI Blacklist Check',
    description:
      'Check whether a phone has been reported lost or stolen in the records available for its IMEI.',
    result:
      'The report shows the blacklist status available at the time of the check. A flagged phone can be blocked from mobile networks. Ask the seller for proof of purchase before paying.',
    limitation:
      'Reporting can lag, and a clear result does not establish ownership or confirm that the phone is SIM unlocked.',
  },
  {
    slug: 'phone-model',
    tier: IMEI_SERVICE_LINKS['phone-model'],
    title: 'Phone Model Check by IMEI',
    description:
      'Identify the brand and model of a phone using its IMEI before buying, selling, or trading it in.',
    result:
      'Quick ID looks up the brand, model, and model number when available. Compare the result with the information in the device settings and the seller’s listing.',
    limitation:
      'A model match does not establish the phone’s condition, blacklist status, or carrier lock status.',
  },
] as const satisfies readonly {
  slug: keyof typeof IMEI_SERVICE_LINKS;
  tier: ImeiServiceTierKey;
  title: string;
  description: string;
  result: string;
  limitation: string;
}[];

export function hasImeiServicePages(merchant: {
  slug: string;
  template_id?: string | null;
  is_published?: boolean | null;
}) {
  return (
    merchant.slug === 'ogabassey' &&
    merchant.template_id === OGABASSEY_TEMPLATE_ID &&
    !isStorefrontUnpublished(merchant)
  );
}

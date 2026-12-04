import { buildRepairQuoteFeedLink } from './repair-quote-link';
import type { RepairFeedItem } from './repairs-feed-data';

export interface AgentRepairsFeedMerchant {
  business_name: string;
  payout_currency?: string | null;
  logo_url?: string | null;
}

export interface AgentRepairsFeedEntry {
  id: string;
  type: 'repair_service';
  title: string;
  service_type: string;
  device: string;
  device_brand: string;
  device_model: string;
  price: number;
  price_currency: string;
  is_from_price: boolean;
  part_quality?: string;
  availability: 'in_stock';
  link: string;
  image_link?: string;
  description?: string;
  merchant_name: string;
  related_product_id?: string;
}

function buildEntry(
  item: RepairFeedItem,
  merchant: AgentRepairsFeedMerchant,
  baseUrl: string
): AgentRepairsFeedEntry {
  const currency = normalizeCurrencyCode(merchant.payout_currency) || 'NGN';
  const imageLink =
    item.productImageUrl || item.deviceImageUrl || merchant.logo_url || null;
  const partQuality = item.partQuality?.trim();
  const description = item.description?.trim();
  const deviceBrand = item.deviceBrand.trim();
  const deviceModel = item.deviceModel.trim();
  const serviceType = item.serviceTypeName.trim();
  const device = [deviceBrand, deviceModel].filter(Boolean).join(' ');
  const service = [device, serviceType].filter(Boolean).join(' ');

  return {
    id: item.quoteId,
    type: 'repair_service',
    title: [service, partQuality]
      .filter(Boolean)
      .join(metaRepairFeed.gradeSeparator),
    service_type: serviceType,
    device,
    device_brand: deviceBrand,
    device_model: deviceModel,
    price: item.price,
    price_currency: currency,
    is_from_price: item.isFromPrice,
    ...(partQuality ? { part_quality: partQuality } : {}),
    availability: 'in_stock',
    link: buildRepairQuoteFeedLink(
      baseUrl,
      item.deviceSlug,
      item.quoteId,
      'agent'
    ),
    ...(imageLink ? { image_link: imageLink } : {}),
    ...(description ? { description } : {}),
    merchant_name: merchant.business_name,
    ...(item.productId ? { related_product_id: item.productId } : {}),
  };
}

/**
 * Builds the agent-repairs JSONL feed: one line per active repair quote.
 * Services are modelled separately from products (`type: 'repair_service'`)
 * so AI agents never conflate a bookable repair with a purchasable product.
 */
export function generateAgentRepairsFeed(
  items: RepairFeedItem[],
  merchant: AgentRepairsFeedMerchant,
  baseUrl: string
): string[] {
  return items.map((item) =>
    JSON.stringify(buildEntry(item, merchant, baseUrl))
  );
}

import { metaRepairFeed } from '@/config/meta-repair-feed';
import { normalizeCurrencyCode } from '@/lib/payments/normalize-currency-code';

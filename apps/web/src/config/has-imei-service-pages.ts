import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { OGABASSEY_TEMPLATE_ID } from './templates';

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

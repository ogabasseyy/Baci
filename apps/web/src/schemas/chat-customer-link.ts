import { z } from 'zod';

export { CHAT_CUSTOMER_LINK_ATTRIBUTE } from '@/lib/chatwoot/customer-link-attribute';

/** The storefront asks for a link for the store whose chat it is showing. */
export const chatCustomerLinkRequestSchema = z.strictObject({
  storeSlug: z.string().trim().min(1).max(120),
});

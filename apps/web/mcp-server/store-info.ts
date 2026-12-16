export type StoreInfoTopic =
  | 'contact'
  | 'shipping'
  | 'returns'
  | 'payment'
  | 'general';

const STORE_INFO_MESSAGES: Record<StoreInfoTopic, string> = {
  general:
    '**Ogabassey** (Ogabassey Services Limited, Ikeja, Lagos) sells new, open-box, and tested pre-owned smartphones, laptops, gaming consoles, and accessories at https://ogabassey.com. Beyond retail, customers can book diagnostics and repairs via Ogabassey Repair Service (https://ogabassey.com/repairs), trade in devices toward an upgrade (https://ogabassey.com/swap), verify phone IMEI status before buying or swapping (https://ogabassey.com/imei-check), and read store background at https://ogabassey.com/about.',
  contact:
    '**Contact**\n\nUse the current Ogabassey help page: https://ogabassey.com/contact.',
  shipping:
    '**Shipping**\n\nReview the current policy at https://ogabassey.com/shipping. Delivery availability, fees, and timing depend on the order and must be confirmed at checkout.',
  returns:
    '**Returns**\n\nReview eligibility and the current process at https://ogabassey.com/returns. Contact support before sending an item back.',
  payment:
    '**Payment**\n\nAvailable payment methods are shown during checkout on https://ogabassey.com.',
};

export function buildStoreInfoResponse(topic?: StoreInfoTopic) {
  const resolvedTopic: StoreInfoTopic = topic ?? 'general';
  const message = STORE_INFO_MESSAGES[resolvedTopic];

  return {
    content: [{ type: 'text' as const, text: message }],
    structuredContent: { topic: resolvedTopic, message },
  };
}

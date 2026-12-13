import 'server-only';

export function getGiftCardEmailConfig(orderId: string) {
  const token = process.env.ZEPTOMAIL_TOKEN?.trim();
  if (!token) return;
  const domain = process.env.ZEPTOMAIL_FROM_DOMAIN?.trim() || 'usebaci.com';

  return {
    token,
    from: { address: `orders@${domain}`, name: 'Ogabassey Orders' },
    orderUrl: `https://ogabassey.com/gift-cards/orders/${orderId}`,
  };
}

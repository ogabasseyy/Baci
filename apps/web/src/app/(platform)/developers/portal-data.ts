import {
  Boxes,
  Braces,
  CircleGauge,
  Code2,
  CreditCard,
  Handshake,
  Layers3,
  Package,
  ShoppingCart,
  Sparkles,
  Truck,
  Webhook,
} from 'lucide-react';
export const modules = [
  ['catalog', 'Catalog', 'Products, prices and availability', 'Scoped', Boxes],
  [
    'checkout',
    'Checkout',
    'Carts and checkout sessions',
    'Approval',
    ShoppingCart,
  ],
  ['payments', 'Payments', 'Invoices and installments', 'Approval', CreditCard],
  ['quotes', 'Logistics', 'Delivery rates and tracking', 'Scoped', Truck],
  ['orders', 'Orders', 'Submit and follow a purchase', 'Approval', Package],
  ['mcp', 'AI & MCP', 'Read-only storefront tools', 'Public', Sparkles],
  [
    'partner-api',
    'Partnerships',
    'Merchant access and credentials',
    'Approval',
    Handshake,
  ],
] as const;
export const nav = [
  [
    'Get started',
    [
      ['overview', 'Overview', Layers3],
      ['examples', 'Request examples', Code2],
      ['partner-api', 'Partner API', Handshake],
    ],
  ],
  [
    'Commerce',
    modules
      .slice(0, 6)
      .map(([id, label, , , icon]) => [id, label, icon] as const),
  ],
  [
    'Reference',
    [
      ['discovery', 'Discovery', Webhook],
      ['rate-limits', 'Rate limits', CircleGauge],
      ['versioning-and-deprecation', 'Versioning', Braces],
    ],
  ],
] as const;

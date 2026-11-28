import type { Route } from 'next';

export type PricingPlan = {
  name: string;
  price: string;
  period?: string;
  description: string;
  features: readonly string[];
  cta: string;
  href: Route;
  variant: 'default' | 'outline';
  popular?: boolean;
};

export type PricingComparisonRow = {
  feature: string;
  free: boolean | string;
  pro: boolean | string;
  premium: boolean | string;
};

export const PRICING_PLANS: readonly PricingPlan[] = [
  {
    name: 'Free',
    price: '₦0',
    description: 'Perfect for testing ideas and launching your first store.',
    features: [
      '1 Store + Free Baci Subdomain',
      'Up to 10 Products',
      'AI Storefront & Visual Builder (29+ Blocks)',
      'Paystack, Korapay, Bank Transfer (DVA) & POD',
      'Discount Codes, Verified Reviews & Messaging',
      'Multi-Branch Store Locations & Mobile Admin App',
      'Standard Support',
    ],
    cta: 'Start Free',
    href: '/onboarding' as Route,
    variant: 'outline',
  },
  {
    name: 'Pro',
    price: '₦5,000',
    period: '/month',
    description: 'For growing businesses that want full marketing & scale.',
    features: [
      'Unlimited Products & Categories',
      'Custom Web Domain + Custom Sender Email',
      'Price Negotiations ("Haggling") & Loyalty Tiers',
      'BNPL (CredPal, Credit Direct, Klump) & Crypto',
      'Ad Pixels, Server-Side CAPI & ROAS Sync',
      'Jumia Marketplace Sync, Feeds & AI SEO Tools',
      'Priority Support & No Baci Transaction Fees',
    ],
    cta: 'Get Started',
    href: '/onboarding?plan=pro' as Route,
    variant: 'default',
    popular: true,
  },
  {
    name: 'Premium',
    price: '₦15,000',
    period: '/month',
    description: 'For multi-staff teams and high-volume sellers.',
    features: [
      'Everything in Pro',
      'Multiple Staff Accounts (8-Role RBAC)',
      'Branch & Staff Paystack Virtual Terminals',
      'Ship on Credit & Serialized Unit Tracking',
      'Executive Summary & Tax Ledger PDF Reports',
      'Agentic Commerce Readiness (UCP/ACP)',
      'Dedicated Account Manager',
    ],
    cta: 'Contact Sales',
    href: '/contact' as Route,
    variant: 'outline',
  },
];

export const PRICING_COMPARISON_ROWS: readonly PricingComparisonRow[] = [
  {
    feature: 'Products & Catalog',
    free: 'Up to 10',
    pro: 'Unlimited',
    premium: 'Unlimited',
  },
  {
    feature: 'AI Store Builder & 29+ Visual Blocks',
    free: true,
    pro: true,
    premium: true,
  },
  {
    feature: 'Discount Codes, Verified Reviews & Messaging',
    free: true,
    pro: true,
    premium: true,
  },
  {
    feature: 'Multi-Branch Store Locations',
    free: true,
    pro: true,
    premium: true,
  },
  {
    feature: 'Price Negotiations ("Haggling")',
    free: false,
    pro: true,
    premium: true,
  },
  {
    feature: 'Paystack, Korapay, Bank Transfer & POD',
    free: true,
    pro: true,
    premium: true,
  },
  {
    feature: 'Mobile Admin App & Barcode Scanner',
    free: true,
    pro: true,
    premium: true,
  },
  {
    feature: 'Custom Domain & Custom Sender Email',
    free: false,
    pro: true,
    premium: true,
  },
  {
    feature: 'Ad Pixels, Server-Side CAPI & Jumia Sync',
    free: false,
    pro: true,
    premium: true,
  },
  {
    feature: 'BNPL, Crypto Checkout & Loyalty Tiers',
    free: false,
    pro: true,
    premium: true,
  },
  {
    feature: 'Multiple Staff Accounts (8-Role RBAC)',
    free: false,
    pro: false,
    premium: true,
  },
  {
    feature: 'Virtual Terminals & Tax Ledger PDF Reports',
    free: false,
    pro: false,
    premium: true,
  },
];

export const PRICING_BILLING_GUARANTEES = [
  'No hidden Baci transaction fees on Pro & Premium',
  'Automated weekly Paystack & Korapay settlements',
  'Switch plans or cancel anytime',
] as const;

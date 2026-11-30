import { COMMERCE_FEATURE_CATEGORIES } from '@/config/platform-features-commerce';
import { OPERATIONS_FEATURE_CATEGORIES } from '@/config/platform-features-operations';
import type {
  PlatformFeatureCategory,
  PlatformRoadmapFeature,
  PlatformSpotlightFeature,
} from '@/config/platform-features-types';

export {
  PLATFORM_AVAILABILITY_NOTE,
  type PlatformFeatureCategory,
  type PlatformFeatureIconKey,
  type PlatformFeatureItem,
  type PlatformFeatureSurface,
  type PlatformRoadmapFeature,
  type PlatformSpotlightFeature,
} from '@/config/platform-features-types';

/**
 * Six flagship capabilities highlighted at the top of usebaci.com and /features.
 * Only verified, general-availability platform capabilities belong here—no
 * merchant-specific modules (e.g. Ogabassey-only workflows) and no unshipped stubs.
 */
export const PLATFORM_SPOTLIGHT_FEATURES: readonly PlatformSpotlightFeature[] =
  [
    {
      id: 'ai-store-builder',
      icon: 'sparkles',
      iconClassName: 'size-6 text-accent',
      title: 'AI Storefront & Visual Builder',
      badge: 'AI-Native',
      description:
        'Generate your store structure, logo, brand palette, and copy in seconds—then customize with 29+ drag-and-drop blocks and a Gemini AI command bar.',
    },
    {
      id: 'price-negotiations',
      icon: 'handshake',
      iconClassName: 'size-6 text-emerald-500',
      title: 'Built-in Price Negotiations',
      badge: 'Pro+',
      description:
        'Let shoppers submit single-item or whole-cart offers with margin-protected counter-offers and accept or decline in real time from Mobile Admin.',
    },
    {
      id: 'discounts-vouchers-loyalty',
      icon: 'ticket',
      iconClassName: 'size-6 text-purple-500',
      title: 'Discount Codes, Vouchers & Loyalty',
      description:
        'Launch percentage or fixed-amount promo codes with usage caps, storefront announcement bars, and Bronze-to-Diamond loyalty tiers that drive repeat sales.',
    },
    {
      id: 'payments-bnpl-crypto',
      icon: 'credit-card',
      iconClassName: 'size-6 text-blue-500',
      title: 'Local Payments, BNPL & Crypto',
      description:
        'Configure Paystack, Korapay, Bank Transfers (DVA), Pay-for-Me links, USDT/USDC crypto, CredPal, Credit Direct, Klump, and Ship on Credit.',
    },
    {
      id: 'mobile-admin-app',
      icon: 'smartphone',
      iconClassName: 'size-6 text-pink-500',
      title: 'Mobile Admin Super-App',
      description:
        'Run operations from your phone: scan barcodes, track serialized units, log expenses, follow up on abandoned checkouts via WhatsApp, and export PDF tax ledgers.',
    },
    {
      id: 'agentic-omnichannel',
      icon: 'bot',
      iconClassName: 'size-6 text-amber-500',
      title: 'Agentic Commerce & Omnichannel',
      badge: 'Pro+',
      description:
        'Sync stock and orders with Jumia, publish Google, Meta, TikTok & OpenAI shopping feeds, and expose WebMCP and UCP/ACP checkout for AI shopping agents.',
    },
  ];

/**
 * Canonical grouped catalog of general Baci platform capabilities.
 * Consumed by usebaci.com (tabbed toolkit) and /features.
 * See docs/PRODUCT_FEATURES.md for the engineering file-path map.
 */
export const PLATFORM_FEATURE_CATEGORIES: readonly PlatformFeatureCategory[] = [
  ...COMMERCE_FEATURE_CATEGORIES,
  ...OPERATIONS_FEATURE_CATEGORIES,
];

/**
 * Upcoming capabilities actively in development or planning.
 * Always rendered with explicit roadmap/coming-soon labels—never claimed as GA.
 */
export const PLATFORM_ROADMAP_FEATURES: readonly PlatformRoadmapFeature[] = [
  {
    id: 'paid-order-amendments',
    icon: 'receipt',
    title: 'Paid Order Amendments',
    status: 'In Development',
    description:
      'Swap an item or variant on an already-paid order while preserving the order number, original payment, stock adjustments, settlement delta, and full audit trail.',
  },
  {
    id: 'multi-lender-financing',
    icon: 'credit-card',
    title: 'Multi-Lender Financing Checkout',
    status: 'In Planning',
    description:
      'One unified, customer-consented checkout that compares installment financing offers across multiple lenders side by side.',
  },
  {
    id: 'modular-headless-agent-authoring',
    icon: 'bot',
    title: 'Agent-First Authoring & Modular Commerce',
    status: 'In Development',
    description:
      'Author Baci storefronts from ChatGPT and AI agents, or plug Baci payments, logistics, and catalog modules into any existing external website.',
  },
  {
    id: 'google-pay-agentic-ucp',
    icon: 'sparkles',
    title: 'Google Pay Agentic Commerce & Full UCP',
    status: 'In Development',
    description:
      'End-to-end Universal Commerce Protocol (UCP) checkout with Google Pay support for autonomous shopping agents.',
  },
  {
    id: 'order-refund-recovery',
    icon: 'shield-check',
    title: 'Order Refund Status & Recovery',
    status: 'In Development',
    description:
      'End-to-end refund lifecycle tracking and automated reconciliation across payment gateways.',
  },
  {
    id: 'experience-builder-publication',
    icon: 'layout',
    title: 'Experience Builder & Publication Workflow',
    status: 'In Development',
    description:
      'Full-code experience-driven storefront authoring with preview, approval, and publication gates powered by the Baci Experience SDK (currently disabled in production).',
  },
];

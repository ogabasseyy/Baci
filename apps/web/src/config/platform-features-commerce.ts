import type { PlatformFeatureCategory } from '@/config/platform-features-types';

export const COMMERCE_FEATURE_CATEGORIES: readonly PlatformFeatureCategory[] = [
  {
    id: 'sell-convert',
    label: 'Sell & Convert',
    shortLabel: 'Sell & Convert',
    tagline:
      'Turn browsers into buyers with negotiations, promo codes, loyalty tiers, messaging, and abandoned-cart recovery.',
    items: [
      {
        id: 'negotiations',
        icon: 'handshake',
        title: 'Price Negotiations ("Haggling")',
        description:
          'Accept single-item or whole-cart offers with automated margin-safe counter-offers, price-match evidence uploads, and instant mobile approvals.',
        surfaces: ['Storefront', 'Mobile Admin'],
        availability: 'Pro+',
      },
      {
        id: 'discount-codes',
        icon: 'ticket',
        title: 'Discount Codes & Promo Vouchers',
        description:
          'Create percentage or fixed-amount codes with minimum spend rules, max discount caps, total/per-customer limits, schedules, and category targeting.',
        surfaces: ['Web', 'Mobile Admin'],
      },
      {
        id: 'loyalty-tiers',
        icon: 'gift',
        title: 'Tiered Loyalty & Rewards',
        description:
          'Reward purchases, signups, birthdays, reviews, and referrals with Bronze-to-Diamond tiers, points multipliers, and checkout redemption rules.',
        surfaces: ['Web', 'Storefront'],
        availability: 'Pro+',
      },
      {
        id: 'smart-cart',
        icon: 'shopping-cart',
        title: 'Smart Cart, Gifting & Live Repricing',
        description:
          'Detect live catalog price changes before checkout, let shoppers gift cart items with custom messages, and compare up to 3 products side by side.',
        surfaces: ['Storefront'],
      },
      {
        id: 'abandoned-followup',
        icon: 'message-circle',
        title: 'Abandoned Checkout Follow-Up Queue',
        description:
          'Spot failed payments, BNPL drop-offs, and expired transfers in a badged mobile queue with gateway error context and 1-tap WhatsApp or phone outreach.',
        surfaces: ['Mobile Admin'],
      },
      {
        id: 'reviews-wishlists',
        icon: 'star',
        title: 'Verified Reviews, Wishlists & Social Proof',
        description:
          'Moderate verified buyer reviews, sync Google Business Profile ratings, enable customer wishlists, and show recent purchase social proof.',
        surfaces: ['Web', 'Storefront'],
      },
      {
        id: 'customer-messaging',
        icon: 'message-circle',
        title: 'Multimodal Customer Messaging Inbox',
        description:
          'Converse with shoppers directly inside Baci Web and Mobile Admin with searchable threads, conversation insights, and instant replies.',
        surfaces: ['Web', 'Mobile Admin'],
      },
    ],
  },
  {
    id: 'payments-fintech',
    label: 'Payments & Fintech',
    shortLabel: 'Payments',
    tagline:
      'Give every shopper a way to pay—from instant bank transfers and BNPL to crypto and target savings.',
    items: [
      {
        id: 'multi-gateway',
        icon: 'credit-card',
        title: 'Paystack, Korapay & Bank Transfer (DVA)',
        description:
          'Accept cards, USSD, dedicated virtual bank accounts, and Pay on Delivery with automated webhook reconciliation and weekly merchant auto-payouts.',
        surfaces: ['Web', 'Storefront'],
        availability: 'Provider setup',
      },
      {
        id: 'bnpl-providers',
        icon: 'wallet',
        title: 'Buy Now, Pay Later (3 Providers)',
        description:
          'Offer instant installment checkout through CredPal, Credit Direct, and Klump with server-signed sessions and mobile WebView support.',
        surfaces: ['Storefront', 'Mobile Admin'],
        availability: 'Pro+ · Provider setup',
      },
      {
        id: 'crypto-checkout',
        icon: 'coins',
        title: 'Crypto Payments (USDT & USDC)',
        description:
          'Accept stablecoin checkout and wallet funding via Juicyway across TRX, ETH, MATIC, and AVAXC with live QR codes and verification polling.',
        surfaces: ['Storefront'],
        availability: 'Pro+ · Provider setup',
      },
      {
        id: 'pay-for-me-invoices',
        icon: 'send',
        title: 'Pay-for-Me Links & Instant Invoices',
        description:
          'Let shoppers generate a shareable Pay-for-Me checkout link or branded invoice PDF so friends, family, or finance teams can complete payment.',
        surfaces: ['Storefront', 'Mobile Admin'],
      },
      {
        id: 'ship-on-credit',
        icon: 'clock',
        title: 'Ship on Credit (Deferred Virtual Account)',
        description:
          'Dispatch trusted orders before payment and automatically generate a dedicated virtual bank account so settlement reconciles when the customer pays.',
        surfaces: ['Mobile Admin'],
        availability: 'Premium · Provider setup',
      },
      {
        id: 'save-to-buy',
        icon: 'piggy-bank',
        title: 'Save-to-Buy Target Savings Goals',
        description:
          'Let customers save toward a product over time with Paystack recurring auto-debit, manual top-ups, pause/resume controls, and target swaps.',
        surfaces: ['Storefront'],
        availability: 'Feature-gated',
      },
      {
        id: 'virtual-terminals',
        icon: 'building',
        title: 'Branch & Staff Virtual Terminals',
        description:
          'Issue Paystack Virtual Terminals and dedicated payment accounts per branch or staff member with real-time payment alerts.',
        surfaces: ['Web', 'Mobile Admin'],
        availability: 'Premium · Provider setup',
      },
      {
        id: 'vtu-commissions',
        icon: 'zap',
        title: 'VTU Airtime, Data & Utility Bills',
        description:
          'Sell airtime, mobile data, cable TV, and electricity directly from your storefront via Kuda and earn commissions on every transaction.',
        surfaces: ['Web', 'Storefront'],
        availability: 'NG · Provider setup',
      },
      {
        id: 'merchant-wallet-funding',
        icon: 'wallet',
        title: 'Merchant Wallet & Dedicated Funding Account',
        description:
          'Track available and pending balances, manage a dedicated merchant funding account, and automate weekly bank settlements.',
        surfaces: ['Web', 'Mobile Admin'],
        availability: 'Provider setup',
      },
    ],
  },
];

import type { PlatformComparisonPage } from './platform-comparison-pages';

export const GLOBAL_COMPARISON_PAGES: readonly PlatformComparisonPage[] = [
  {
    slug: 'shopify',
    competitorName: 'Shopify',
    lastVerified: 'April 2026',
    metaTitle: 'Baci vs Shopify in Nigeria (2026): Naira Billing & AI Setup',
    metaDescription:
      'Compare Baci vs Shopify for Nigerian merchants: USD subscription fees vs local Naira workflows, payment gateways, and setup speed.',
    heroEyebrow: 'Platform Comparison • Reviewed April 2026',
    heroTitle: 'Baci vs Shopify for Nigerian online businesses',
    heroSubtitle:
      'Shopify is a global standard, while USD billing and third-party apps can add cost and setup overhead in Nigeria. See how Baci compares for local merchants.',
    verdict:
      'Choose Baci for faster AI-guided launch, local Nigerian payment and delivery readiness, and predictable local-first operations. Choose Shopify if you sell primarily in North America/Europe and need its large third-party app marketplace.',
    rows: [
      {
        feature: 'Billing currency',
        baci: 'Built for Nigerian merchants with local-first pricing workflows',
        competitor: 'Monthly USD subscription plans and optional paid apps',
      },
      {
        feature: 'Time to first storefront',
        baci: 'AI onboarding generates your starter storefront in ~2 minutes',
        competitor: 'Manual theme setup and app configuration',
      },
      {
        feature: 'Nigerian checkout readiness',
        baci: 'Local Naira transfers, cards, and regional logistics workflows built in',
        competitor:
          'Typically relies on third-party gateway integrations and manual setup',
      },
      {
        feature: 'WhatsApp, social & SEO',
        baci: 'Built for Instagram/WhatsApp buyers with Next.js speed & JSON-LD schema',
        competitor:
          'Often relies on additional apps for WhatsApp workflows & custom schema',
      },
    ],
    whenToChooseBaci: [
      'You want predictable local-first operations without managing USD app stacks',
      'Your buyers shop primarily from Nigeria via Instagram, WhatsApp, and Google Search',
    ],
    whenToChooseCompetitor: [
      'Your primary market is the US, UK, or EU using Shopify Payments',
      'You rely on niche enterprise integrations exclusive to the Shopify App Store',
    ],
    faqs: [
      {
        question: 'Is Baci easier to set up than Shopify?',
        answer:
          'Yes. Baci uses an AI chat onboarding flow that configures your business type, brand colors, and live preview automatically.',
      },
      {
        question: 'Can I use my own custom domain like Shopify?',
        answer:
          'Yes. Connect any .com, .com.ng, or .ng domain and keep your brand identity when switching from Shopify.',
      },
    ],
  },
  {
    slug: 'woocommerce',
    competitorName: 'WooCommerce',
    lastVerified: 'April 2026',
    metaTitle: 'Baci vs WooCommerce (2026): Managed AI Store vs WordPress',
    metaDescription:
      'Compare Baci vs WooCommerce: skip hosting renewals, plugin maintenance, and security patches with a fast managed AI storefront on Baci.',
    heroEyebrow: 'Platform Comparison • Reviewed April 2026',
    heroTitle: 'Baci vs WooCommerce: Sell more, maintain zero plugins',
    heroSubtitle:
      'WooCommerce gives developers full control, while self-managed hosting, plugin updates, and performance tuning take ongoing effort. Compare the trade-offs.',
    verdict:
      'Choose Baci if you want a fast, managed storefront that launches in minutes without hiring a WordPress developer. Choose WooCommerce if you have an in-house PHP/WordPress team needing deep custom server code.',
    rows: [
      {
        feature: 'Hosting & maintenance',
        baci: 'Fully managed, fast global edge hosting with zero plugin updates',
        competitor:
          'Self-managed hosting, SSL, backups & plugin security patches',
      },
      {
        feature: 'Launch time',
        baci: 'Live preview in ~2 minutes via AI onboarding',
        competitor: 'Typically requires theme, plugin & gateway configuration',
      },
      {
        feature: 'Mobile page speed',
        baci: 'Modern Next.js architecture tuned for Core Web Vitals',
        competitor:
          'Performance depends on hosting quality, caching & plugin overhead',
      },
      {
        feature: 'Local Nigerian setup',
        baci: 'Local Naira payments & commerce workflows ready out of the box',
        competitor:
          'Requires installing and maintaining third-party payment plugins',
      },
    ],
    whenToChooseBaci: [
      'You want to spend time selling instead of maintaining WordPress plugins and hosting',
      'You want fast mobile load speeds on Nigerian 4G networks with AI-assisted setup',
    ],
    whenToChooseCompetitor: [
      'You already have a dedicated WordPress/PHP developer maintaining your stack',
      'You require custom self-hosted WordPress plugins tightly coupled to your site',
    ],
    faqs: [
      {
        question: 'Do I need to buy separate web hosting for Baci?',
        answer:
          'No. Hosting, SSL certificates, and performance optimization are all managed for you.',
      },
      {
        question: 'Is Baci good for SEO compared to WordPress?',
        answer:
          'Yes. Baci generates clean semantic HTML, sitemaps, and JSON-LD schema automatically, and lets you connect your existing domain anytime.',
      },
    ],
  },
];

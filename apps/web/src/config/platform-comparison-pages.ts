import type { PlatformLandingFaq } from './platform-vertical-pages';

export interface PlatformComparisonRow {
  feature: string;
  baci: string;
  competitor: string;
}

export interface PlatformComparisonPage {
  slug: string;
  competitorName: string;
  metaTitle: string;
  metaDescription: string;
  heroEyebrow: string;
  heroTitle: string;
  heroSubtitle: string;
  verdict: string;
  rows: readonly PlatformComparisonRow[];
  whenToChooseBaci: readonly string[];
  whenToChooseCompetitor: readonly string[];
  faqs: readonly PlatformLandingFaq[];
}

export const PLATFORM_COMPARISON_PAGES: readonly PlatformComparisonPage[] = [
  {
    slug: 'bumpa',
    competitorName: 'Bumpa',
    metaTitle: 'Baci vs Bumpa (2026): Storefront Design, AI Setup & Growth',
    metaDescription:
      'Compare Baci vs Bumpa for Nigerian online stores: AI storefront builder, custom themes, SEO performance, inventory, and Naira checkout.',
    heroEyebrow: 'Platform Comparison • Updated 2026',
    heroTitle: 'Baci vs Bumpa: Which store builder fits your brand?',
    heroSubtitle:
      'Both platforms help Nigerian merchants sell online. Here is how Baci and Bumpa compare on storefront design, AI setup, SEO, and day-to-day operations.',
    verdict:
      'Choose Baci if you want an AI-built branded storefront, deeper visual customization, and strong Google SEO out of the box. Choose Bumpa if you primarily need a simple mobile bookkeeping and POS ledger.',
    rows: [
      {
        feature: 'Storefront setup',
        baci: 'AI-assisted chat builds your storefront, starter logo & brand colors in minutes',
        competitor: 'Template-based mobile app store setup',
      },
      {
        feature: 'Visual customization',
        baci: 'Full visual page builder, custom sections & brand theming',
        competitor: 'Standardized catalog layouts with limited section editing',
      },
      {
        feature: 'SEO & organic traffic',
        baci: 'Server-rendered pages, automatic JSON-LD schema & built-in store blog',
        competitor: 'Basic store metadata without a full SEO content engine',
      },
      {
        feature: 'Local Naira payments & variants',
        baci: 'Native Naira transfers/cards plus multi-option variants & live stock',
        competitor: 'Local Naira gateways & mobile inventory tracking',
      },
    ],
    whenToChooseBaci: [
      'You want a distinctive branded storefront with AI-assisted setup and custom sections',
      'You care about ranking on Google with structured data, fast Core Web Vitals, and a store blog',
    ],
    whenToChooseCompetitor: [
      'Your team is already deeply invested in Bumpa’s existing mobile POS workflow',
      'You only need basic catalog links and do not need custom landing pages or SEO blogging',
    ],
    faqs: [
      {
        question: 'Can I migrate my products from Bumpa to Baci?',
        answer:
          'Yes. You can create your Baci store in minutes, import or add your top products, and point your custom domain to Baci whenever you are ready.',
      },
      {
        question: 'Can I preview my Baci store before paying anything?',
        answer:
          'Yes. Preview your live branded storefront with Naira checkout for free — no credit card required.',
      },
    ],
  },
  {
    slug: 'shopify',
    competitorName: 'Shopify',
    metaTitle: 'Baci vs Shopify in Nigeria (2026): Naira Billing & AI Setup',
    metaDescription:
      'Compare Baci vs Shopify for Nigerian merchants: USD subscription fees vs local Naira workflows, payment gateways, and setup speed.',
    heroEyebrow: 'Platform Comparison • Updated 2026',
    heroTitle: 'Baci vs Shopify for Nigerian online businesses',
    heroSubtitle:
      'Shopify is a global standard, but USD card billing and paid add-ons add up fast in Nigeria. See how Baci compares for local merchants.',
    verdict:
      'Choose Baci for faster AI-guided launch, local Nigerian payment and delivery readiness, and predictable local-first operations. Choose Shopify if you sell primarily in North America/Europe and need its large third-party app marketplace.',
    rows: [
      {
        feature: 'Billing currency',
        baci: 'Built for Nigerian merchants without USD card headaches',
        competitor: 'Monthly USD subscription + paid USD apps',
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
          'Requires third-party gateway plugins and manual configuration',
      },
      {
        feature: 'WhatsApp, social & SEO',
        baci: 'Built for Instagram/WhatsApp buyers with Next.js speed & JSON-LD schema',
        competitor:
          'Requires extra paid apps for WhatsApp flows & advanced schema',
      },
    ],
    whenToChooseBaci: [
      'You want to avoid USD billing surprises and expensive monthly app stacks',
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
    slug: 'selar',
    competitorName: 'Selar',
    metaTitle: 'Baci vs Selar (2026): Full Online Store vs Digital Products',
    metaDescription:
      'Compare Baci vs Selar: build a branded multi-product ecommerce storefront with variants and inventory vs simple digital checkout links.',
    heroEyebrow: 'Platform Comparison • Updated 2026',
    heroTitle: 'Baci vs Selar: Physical storefront or creator checkout?',
    heroSubtitle:
      'Selar excels at ebooks and courses, while Baci is purpose-built for growing retail brands selling physical inventory with variants, shipping, and custom storefronts.',
    verdict:
      'Choose Baci if you sell physical goods (fashion, phones, beauty, food, hair) and want a full branded storefront with cart, variants, and SEO. Choose Selar if you mainly sell ebooks, courses, or event tickets.',
    rows: [
      {
        feature: 'Best fit',
        baci: 'Physical retail brands, multi-SKU catalogs & growing storefronts',
        competitor: 'Creators selling ebooks, courses, and digital downloads',
      },
      {
        feature: 'Shopping cart & catalog',
        baci: 'Full multi-item cart, category navigation, filters & search',
        competitor: 'Optimized for single-product checkout pages',
      },
      {
        feature: 'Product variants & inventory',
        baci: 'Sizes, colors, storage, lengths & stock tracking per variant',
        competitor: 'Basic options geared toward digital tiers',
      },
      {
        feature: 'Branding & organic SEO',
        baci: 'Custom themes, visual builder, domain ownership, blog & product schema',
        competitor:
          'Creator profile page with limited storefront SEO customization',
      },
    ],
    whenToChooseBaci: [
      'You sell physical products with sizes, colors, delivery zones, and real stock counts',
      'You want a flagship branded website with multi-item cart and category browsing',
    ],
    whenToChooseCompetitor: [
      'You primarily sell digital downloads, online courses, or coaching tickets',
      'You rely on Selar’s creator affiliate network for digital launches',
    ],
    faqs: [
      {
        question:
          'Can I sell physical products on Baci with multi-item checkout?',
        answer:
          'Yes. Shoppers can browse categories, filter products, add multiple items to their cart, and check out in one payment.',
      },
      {
        question: 'Can I try Baci before moving my store?',
        answer:
          'Yes. Preview your branded storefront in under 2 minutes for free with transparent local-first pricing.',
      },
    ],
  },
  {
    slug: 'paystack-storefront',
    competitorName: 'Paystack Storefront',
    metaTitle: 'Baci vs Paystack Storefront (2026): Full Store vs Quick Links',
    metaDescription:
      'Compare Baci vs Paystack Storefront: upgrade from a basic payment link catalog to a customizable SEO-ready online store.',
    heroEyebrow: 'Platform Comparison • Updated 2026',
    heroTitle: 'Baci vs Paystack Storefront: Ready to outgrow payment links?',
    heroSubtitle:
      'Paystack Storefront is great for taking your first quick online payment, while Baci gives you a complete brand website, custom domain, and growth tools.',
    verdict:
      'Choose Baci when you are ready for a true branded ecommerce website with custom design, SEO, variant management, and analytics. Keep Paystack Storefront if you only need a quick temporary link for 1–3 items.',
    rows: [
      {
        feature: 'Brand & design control',
        baci: 'Custom hero banners, sections, brand colors & visual editor',
        competitor: 'Fixed product grid layout',
      },
      {
        feature: 'Custom domain & SEO',
        baci: 'Custom domains, rich JSON-LD schema, sitemap & built-in blog',
        competitor: 'Hosted under Paystack link with minimal SEO tools',
      },
      {
        feature: 'AI store onboarding',
        baci: 'Guided AI setup builds your storefront and starter assets',
        competitor: 'Manual product upload inside payment dashboard',
      },
      {
        feature: 'Order & customer management',
        baci: 'Dedicated merchant dashboard for orders, stock & customers',
        competitor: 'Payment-centric transaction log',
      },
    ],
    whenToChooseBaci: [
      'You want customers to remember your brand domain instead of a payment link',
      'You want Google organic traffic, richer product pages, and growing inventory controls',
    ],
    whenToChooseCompetitor: [
      'You only sell one or two items occasionally and do not need a full website',
      'You just want a fast payment link with zero storefront customization',
    ],
    faqs: [
      {
        question: 'Can I still accept Paystack-style local payments on Baci?',
        answer:
          'Yes. Baci supports local Nigerian card and bank transfer payments so your checkout stays familiar for shoppers.',
      },
      {
        question: 'How fast can I upgrade from a Paystack Storefront to Baci?',
        answer:
          'Generate your Baci storefront in 2 minutes with zero coding and list your top products the same day.',
      },
    ],
  },
  {
    slug: 'woocommerce',
    competitorName: 'WooCommerce',
    metaTitle: 'Baci vs WooCommerce (2026): Managed AI Store vs WordPress',
    metaDescription:
      'Compare Baci vs WooCommerce: skip hosting renewals, slow plugins, and security patches with a fast managed AI storefront on Baci.',
    heroEyebrow: 'Platform Comparison • Updated 2026',
    heroTitle: 'Baci vs WooCommerce: Sell more, maintain zero plugins',
    heroSubtitle:
      'WooCommerce gives developers full control, but hosting, plugin conflicts, and slow mobile load times cost small teams sales. Compare the trade-offs.',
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
        competitor: 'Days or weeks of theme, plugin & gateway setup',
      },
      {
        feature: 'Mobile page speed',
        baci: 'Modern Next.js architecture tuned for Core Web Vitals',
        competitor: 'Often slows down as WooCommerce plugins accumulate',
      },
      {
        feature: 'Local Nigerian setup',
        baci: 'Local Naira payments & commerce workflows ready out of the box',
        competitor:
          'Requires installing and maintaining third-party payment plugins',
      },
    ],
    whenToChooseBaci: [
      'You want to spend time selling instead of fixing broken WordPress plugins or slow hosting',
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

export function getPlatformComparisonPage(
  slug: string
): PlatformComparisonPage | undefined {
  return PLATFORM_COMPARISON_PAGES.find((page) => page.slug === slug);
}

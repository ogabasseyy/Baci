import type { PlatformComparisonPage } from './platform-comparison-pages';

export const LOCAL_COMPARISON_PAGES: readonly PlatformComparisonPage[] = [
  {
    slug: 'bumpa',
    competitorName: 'Bumpa',
    lastVerified: 'April 2026',
    metaTitle: 'Baci vs Bumpa (2026): Storefront Design, AI Setup & Growth',
    metaDescription:
      'Compare Baci vs Bumpa for Nigerian online stores: AI storefront builder, custom themes, SEO performance, inventory, and Naira checkout.',
    heroEyebrow: 'Platform Comparison • Reviewed April 2026',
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
        competitor:
          'Preset catalog templates focused on speed over custom page layouts',
      },
      {
        feature: 'SEO & organic traffic',
        baci: 'Server-rendered pages, automatic JSON-LD schema & built-in store blog',
        competitor:
          'Standard store metadata oriented around social link sharing',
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
    slug: 'selar',
    competitorName: 'Selar',
    lastVerified: 'April 2026',
    metaTitle: 'Baci vs Selar (2026): Full Online Store vs Digital Products',
    metaDescription:
      'Compare Baci vs Selar: build a branded multi-product ecommerce storefront with variants and inventory vs simple digital checkout links.',
    heroEyebrow: 'Platform Comparison • Reviewed April 2026',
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
        competitor:
          'Simpler product options geared primarily toward digital tiers',
      },
      {
        feature: 'Branding & organic SEO',
        baci: 'Custom themes, visual builder, domain ownership, blog & product schema',
        competitor:
          'Creator profile storefront with fewer custom layout and SEO controls',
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
    lastVerified: 'April 2026',
    metaTitle: 'Baci vs Paystack Storefront (2026): Full Store vs Quick Links',
    metaDescription:
      'Compare Baci vs Paystack Storefront: upgrade from a basic payment link catalog to a customizable SEO-ready online store.',
    heroEyebrow: 'Platform Comparison • Reviewed April 2026',
    heroTitle: 'Baci vs Paystack Storefront: Ready to outgrow payment links?',
    heroSubtitle:
      'Paystack Storefront is great for taking your first quick online payment, while Baci gives you a complete brand website, custom domain, and growth tools.',
    verdict:
      'Choose Baci when you are ready for a true branded ecommerce website with custom design, SEO, variant management, and analytics. Keep Paystack Storefront if you only need a quick temporary link for 1–3 items.',
    rows: [
      {
        feature: 'Brand & design control',
        baci: 'Custom hero banners, sections, brand colors & visual editor',
        competitor: 'Streamlined product grid with minimal layout options',
      },
      {
        feature: 'Custom domain & SEO',
        baci: 'Custom domains, rich JSON-LD schema, sitemap & built-in blog',
        competitor:
          'Hosted storefront link focused on quick payment collection',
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
];

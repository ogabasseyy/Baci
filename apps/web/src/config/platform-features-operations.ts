import type { PlatformFeatureCategory } from '@/config/platform-features-types';

export const OPERATIONS_FEATURE_CATEGORIES: readonly PlatformFeatureCategory[] =
  [
    {
      id: 'ai-builder',
      label: 'AI & Store Builder',
      shortLabel: 'AI & Builder',
      tagline:
        'Go from idea to a customized, AI-discoverable storefront in minutes without writing a line of code.',
      items: [
        {
          id: 'ai-store-generation',
          icon: 'sparkles',
          title: 'AI-Powered Store Generation',
          description:
            'Answer a few questions about your business to generate your storefront structure, copy, branding, and curated homepage automatically.',
          surfaces: ['Web'],
        },
        {
          id: 'branding-bg-removal',
          icon: 'palette',
          title: 'AI Logo, Background Removal & Smart Theming',
          description:
            'Generate business names and logos with AI, strip image backgrounds right in the browser, and extract matching brand color palettes automatically.',
          surfaces: ['Web'],
        },
        {
          id: 'puck-visual-builder',
          icon: 'layout',
          title: 'Visual Builder (29+ Blocks) & AI Command Bar',
          description:
            'Edit Mobile, Tablet, and Desktop layouts with drag-and-drop blocks, theme/CSS controls, a Gemini natural-language command bar, and CopilotKit.',
          surfaces: ['Web', 'Mobile Admin'],
        },
        {
          id: 'price-list-sheets',
          icon: 'file-spreadsheet',
          title: 'AI Price-List Paste & Google Sheets Sync',
          description:
            'Paste raw WhatsApp or text price lists for AI parsing into staged products, upload CSVs, or link a live Google Sheet to keep inventory synced.',
          surfaces: ['Web'],
        },
        {
          id: 'ai-seo-enrichment',
          icon: 'search',
          title: 'AI Product Enrichment, SEO & FAQ Builder',
          description:
            'Batch-generate SEO descriptions, SKUs, attributes, meta tags, and storefront FAQs, and fill missing product images in one workflow.',
          surfaces: ['Web'],
          availability: 'Pro+',
        },
        {
          id: 'agentic-commerce',
          icon: 'bot',
          title: 'Agentic Commerce (UCP/ACP & WebMCP)',
          description:
            'Expose /agent-commerce.json, /agent-trust.json, WebMCP browser tools, LLM .md pages, and signed agentic checkout sessions with crawler controls.',
          surfaces: ['Web', 'Storefront'],
          availability: 'Readiness & auth apply',
        },
        {
          id: 'experience-builder',
          icon: 'layout',
          title: 'Experience Builder & Publication Workflow',
          description:
            'Author custom storefront experiences with preview, approval, and publication gates powered by the Baci Experience SDK.',
          surfaces: ['Web'],
        },
      ],
    },
    {
      id: 'operations-mobile',
      label: 'Operations & Mobile Admin',
      shortLabel: 'Operations',
      tagline:
        'Inventory, multi-branch teams, expenses, profit tracking, and shipping—engineered for mobile-first merchants.',
      items: [
        {
          id: 'branches-staff',
          icon: 'users',
          title: 'Multi-Branch Switching & 8-Role Staff RBAC',
          description:
            'Scope dashboards, orders, and expenses by branch and invite team members across 8 roles (Admin, Manager, Sales, Inventory, Accountant, Support, Marketing, Fulfillment).',
          surfaces: ['Web', 'Mobile Admin'],
          availability: 'Premium',
        },
        {
          id: 'barcode-scanner',
          icon: 'scan-barcode',
          title: 'Native Camera Barcode & SKU Scanner',
          description:
            'Scan QR, EAN, UPC, or Code128/39/93 barcodes with your phone camera to jump straight to a product or pre-fill SKUs during stock intake.',
          surfaces: ['Mobile Admin'],
        },
        {
          id: 'serialized-units',
          icon: 'package',
          title: 'Serialized Unit Inventory & Batch Restock',
          description:
            'Restock and track serialized inventory units by branch and source, scan serials during dispatch, and inspect individual unit status.',
          surfaces: ['Mobile Admin'],
        },
        {
          id: 'expenses-profit',
          icon: 'receipt',
          title: 'Expenses, Profit Review & Item Reconciliation',
          description:
            'Log business expenses with receipt photos, inline-edit missing cost prices to see true monthly profit, and reconcile unlinked custom order items.',
          surfaces: ['Mobile Admin'],
        },
        {
          id: 'pdf-reports',
          icon: 'file-text',
          title: 'CSV/PDF Order, Executive & Tax Ledger Reports',
          description:
            'Generate and share branded PDF invoices, receipts, filtered order summaries, Executive Summaries, and Tax Ledger reports directly from your phone.',
          surfaces: ['Mobile Admin'],
          availability: 'Premium',
        },
        {
          id: 'forecasting-rfm',
          icon: 'bar-chart',
          title: 'Demand Forecasting, Reorder Alerts & RFM CRM',
          description:
            'Monitor sales-velocity inventory forecasts, low-stock push alerts, reorder suggestions, and automated RFM customer segmentation.',
          surfaces: ['Web'],
          availability: 'Pro+',
        },
        {
          id: 'shipping-logistics',
          icon: 'truck',
          title: 'GIGL, Topship, Airport & Pickup Delivery',
          description:
            'Offer live multi-carrier shipping quotes, self-fulfillment, airport delivery, pickup stations, rider WhatsApp handoff, and live tracking.',
          surfaces: ['Web', 'Storefront', 'Mobile Admin'],
          availability: 'Carrier coverage applies',
        },
      ],
    },
    {
      id: 'growth-compliance',
      label: 'Growth, Domains & Compliance',
      shortLabel: 'Growth & Trust',
      tagline:
        'Own your domain, sync ad spend and marketplaces, migrate existing orders, and stay tax-compliant.',
      items: [
        {
          id: 'jumia-sync',
          icon: 'store',
          title: 'Jumia Marketplace Integration',
          description:
            'Connect your Jumia Seller Center account via OAuth to import/export products, synchronize stock levels, and manage orders in one place.',
          surfaces: ['Web', 'Mobile Admin'],
          availability: 'Pro+ · Provider setup',
        },
        {
          id: 'ad-capi-roas',
          icon: 'megaphone',
          title: 'Ad Pixels, Server-Side CAPI & Spend ROAS',
          description:
            'Connect Meta, Google GA4/Ads, TikTok (including native TikTok Business App Events), and Snapchat for daily ad spend sync, server-side CAPI, and Safari ITP-safe 90-day attribution.',
          surfaces: ['Web', 'Mobile Admin'],
          availability: 'Pro+ · Provider setup',
        },
        {
          id: 'shopping-feeds',
          icon: 'rss',
          title: 'Google, Meta, TikTok & OpenAI Product Feeds',
          description:
            'Publish verified XML and JSONL product feeds automatically so your catalog stays indexed across shopping ads and AI search engines.',
          surfaces: ['Web'],
          availability: 'Pro+',
        },
        {
          id: 'blog-cms',
          icon: 'pen-tool',
          title: 'Built-in Blog Engine (Google Discover Ready)',
          description:
            'Publish SEO-optimized articles with embedded products, E-E-A-T author profiles, AI rewriting, RSS feeds, and Zoho Campaigns email sync.',
          surfaces: ['Web', 'Mobile Admin'],
        },
        {
          id: 'domains-email',
          icon: 'globe',
          title: 'In-App Domains & Custom Sender Email',
          description:
            'Search and buy custom domains via Paystack with automatic SSL, DNS/WHOIS management, and verified custom sender email domains (noreply@yourstore.com).',
          surfaces: ['Web', 'Mobile Admin'],
          availability: 'Starter+ / Pro+',
        },
        {
          id: 'bumpa-migration',
          icon: 'arrow-up-right',
          title: 'Bumpa CSV Migration & Receipt-Claim Campaigns',
          description:
            'Import historical orders and products from Bumpa CSVs and send customers automated claim links so their past receipts attach to their new accounts.',
          surfaces: ['Web'],
        },
        {
          id: 'kyc-tax-firs',
          icon: 'shield-check',
          title: 'Nigerian KYC (NIN/BVN/CAC) & 7.5% VAT / FIRS',
          description:
            'Verify NIN, BVN, and CAC records in-app, configure 7.5% VAT collection, verify your FIRS TIN, and publish structured trust and return policies.',
          surfaces: ['Web', 'Mobile Admin'],
          availability: 'NG',
        },
        {
          id: 'passkeys-2fa',
          icon: 'key-round',
          title: 'Passkeys, Authenticator 2FA & Recovery Codes',
          description:
            'Protect merchant and staff accounts with WebAuthn passkeys, TOTP authenticator apps, one-time recovery codes, and full order audit trails.',
          surfaces: ['Web', 'Mobile Admin'],
        },
        {
          id: 'partner-channel-api',
          icon: 'arrow-up-right',
          title: 'Partner & External Sales-Channel API (v1)',
          description:
            'Syndicate versioned catalog snapshots, serve real-time quotes, and accept order submissions from external partner channels.',
          surfaces: ['Web'],
          availability: 'Partner access',
        },
      ],
    },
  ];

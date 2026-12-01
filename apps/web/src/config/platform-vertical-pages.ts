export interface PlatformVerticalFeature {
  title: string;
  description: string;
}

export interface PlatformLandingFaq {
  question: string;
  answer: string;
}

export interface PlatformVerticalPage {
  slug: string;
  businessTypeId: string;
  shortLabel: string;
  metaTitle: string;
  metaDescription: string;
  heroEyebrow: string;
  heroTitle: string;
  heroSubtitle: string;
  sampleStoreName: string;
  painPoints: readonly string[];
  features: readonly PlatformVerticalFeature[];
  faqs: readonly PlatformLandingFaq[];
}

export const PLATFORM_VERTICAL_PAGES: readonly PlatformVerticalPage[] = [
  {
    slug: 'fashion',
    businessTypeId: 'fashion',
    shortLabel: 'Fashion & Apparel',
    metaTitle: 'Online Store Builder for Fashion Brands in Nigeria | Baci',
    metaDescription:
      'Launch a branded fashion storefront with size and color variants, Naira checkout, and WhatsApp order sync in 2 minutes with Baci.',
    heroEyebrow: 'Baci for Fashion & Apparel',
    heroTitle: 'Turn Instagram & WhatsApp fashion shoppers into instant orders',
    heroSubtitle:
      'Showcase collections with size and color variants, accept Naira cards and bank transfers, and stop losing buyers in slow DM replies.',
    sampleStoreName: 'Lagos Threads',
    painPoints: [
      'Answering "what sizes are left?" 40 times a day in Instagram DMs',
      'Sending bank details manually and chasing transfer screenshots',
      'Overselling limited drops because stock is tracked in notebooks',
    ],
    features: [
      {
        title: 'Size, color & fit variants',
        description:
          'List S–XXL sizes, colors, and live stock counts per variant so shoppers self-serve accurately.',
      },
      {
        title: 'Lookbook-ready mobile storefront',
        description:
          'Fast, editorial product pages built for shoppers clicking from Instagram bio and TikTok.',
      },
      {
        title: 'Instant Naira checkout',
        description:
          'Accept bank transfers, cards, and USSD with automatic payment confirmation and receipts.',
      },
      {
        title: 'Nationwide delivery options',
        description:
          'Offer Lagos dispatch or interstate shipping rates right at checkout without manual quotes.',
      },
    ],
    faqs: [
      {
        question: 'Can I list different sizes and colors for one outfit?',
        answer:
          'Yes. Baci supports product variants with separate stock quantities and pricing for every size and color combination.',
      },
      {
        question: 'How fast can I launch my fashion store on Baci?',
        answer:
          'You can preview your branded storefront in under 2 minutes, add your first outfit, and share your store link immediately — no card required.',
      },
    ],
  },
  {
    slug: 'electronics',
    businessTypeId: 'electronics',
    shortLabel: 'Phones & Electronics',
    metaTitle: 'Online Store Builder for Phone & Electronics Sellers | Baci',
    metaDescription:
      'Sell phones, laptops, and gadgets online with storage and condition variants, specs tables, and verified Naira payments on Baci.',
    heroEyebrow: 'Baci for Phones & Electronics',
    heroTitle: 'Sell phones, laptops & gadgets with a storefront buyers trust',
    heroSubtitle:
      'Organize storage capacities, conditions, and warranty details clearly so high-ticket buyers check out with confidence.',
    sampleStoreName: 'Ikeja Tech Hub',
    painPoints: [
      'Buyers hesitating to transfer ₦500k+ without a professional website',
      'Repeating battery health, storage, and warranty specs in every chat',
      'Tracking IMEI, stock levels, and daily price updates across channels',
    ],
    features: [
      {
        title: 'Storage & condition variants',
        description:
          'Structure 128GB/256GB/512GB options and New vs UK Used pricing cleanly on one product page.',
      },
      {
        title: 'Structured specs & trust signals',
        description:
          'Display warranty terms, condition grades, and verified business details to convert high-ticket orders.',
      },
      {
        title: 'Real-time inventory control',
        description:
          'Update stock and prices from your phone or laptop so out-of-stock devices never get double-sold.',
      },
      {
        title: 'Order tracking & invoices',
        description:
          'Generate branded order receipts and keep every customer purchase organized in one dashboard.',
      },
    ],
    faqs: [
      {
        question: 'Can I sell both brand-new and pre-owned devices?',
        answer:
          'Yes. You can label device condition, storage, and warranty details per product or variant.',
      },
      {
        question: 'Does Baci support high-value Naira transfers?',
        answer:
          'Yes. Shoppers can pay via verified bank transfer and local card options, and you can connect your own .com or .com.ng domain anytime.',
      },
    ],
  },
  {
    slug: 'skincare',
    businessTypeId: 'health-beauty',
    shortLabel: 'Skincare & Beauty',
    metaTitle: 'Online Store Builder for Skincare & Beauty Brands | Baci',
    metaDescription:
      'Build a skincare and beauty storefront with routine bundles, ingredient details, and effortless repeat orders in Nigeria.',
    heroEyebrow: 'Baci for Skincare & Beauty',
    heroTitle: 'Grow repeat orders for your skincare & beauty brand',
    heroSubtitle:
      'Present ingredients, skin-type guidance, and routine bundles on a clean storefront designed to turn first-time buyers into loyal fans.',
    sampleStoreName: 'Glow Craft Lagos',
    painPoints: [
      'Customers asking the same routine and skin-type questions on WhatsApp',
      'Missing repeat sales because past orders are buried in chat history',
      'Struggling to bundle cleansers, serums, and sunscreens cleanly',
    ],
    features: [
      {
        title: 'Rich product & routine pages',
        description:
          'Highlight key ingredients, usage steps, and skin-type suitability right beside the Buy button.',
      },
      {
        title: 'Size & shade variants',
        description:
          'Offer 50ml/100ml bottles, refill packs, or makeup shades with clear photos and pricing.',
      },
      {
        title: 'Customer history & repeat marketing',
        description:
          'Keep every buyer record in one place so you can bring customers back when refills run low.',
      },
      {
        title: 'Mobile-first checkout',
        description:
          'Let Instagram and TikTok shoppers complete checkout in seconds without leaving their phone.',
      },
    ],
    faqs: [
      {
        question: 'Can I sell skincare bundles and single items together?',
        answer:
          'Yes. You can create routine bundles alongside individual products and manage inventory from one dashboard.',
      },
      {
        question: 'Can I match the storefront to my brand colors?',
        answer:
          'Yes. Baci generates a starter palette from your brand and lets you customize colors, logo, and local Naira checkout anytime.',
      },
    ],
  },
  {
    slug: 'food',
    businessTypeId: 'food-beverage',
    shortLabel: 'Food, Bakery & Snacks',
    metaTitle: 'Online Store Builder for Food & Bakery Businesses | Baci',
    metaDescription:
      'Take prepaid food, cake, pastry, and snack orders online without WhatsApp chaos. Launch your food storefront on Baci.',
    heroEyebrow: 'Baci for Food, Bakery & Snacks',
    heroTitle: 'Take prepaid food & bakery orders without WhatsApp chaos',
    heroSubtitle:
      'Collect exact flavors, pack sizes, delivery addresses, and upfront payment before you start prepping or baking.',
    sampleStoreName: 'Abuja Bakehouse',
    painPoints: [
      'Orders scattered across voice notes, WhatsApp texts, and Instagram DMs',
      'Last-minute cancellations on unpaid cash-on-delivery orders',
      'Forgetting custom flavors, toppings, or delivery notes during busy weekends',
    ],
    features: [
      {
        title: 'Upfront payment before prep',
        description:
          'Confirm every order with instant Naira payment so you never waste ingredients on no-shows.',
      },
      {
        title: 'Pack sizes & flavor options',
        description:
          'Let customers pick box sizes, cake tiers, or spice levels cleanly without back-and-forth messages.',
      },
      {
        title: 'Clear order queue',
        description:
          'See every paid order, customer phone number, and delivery address in one organized list.',
      },
      {
        title: 'Shareable menu link',
        description:
          'Drop one clean storefront link on your WhatsApp Status, Instagram bio, and broadcast lists.',
      },
    ],
    faqs: [
      {
        question: 'Does Baci work for home bakers and small-chop vendors?',
        answer:
          'Yes. Home kitchens, bakeries, snack brands, and packaged food sellers use Baci to collect structured prepaid orders.',
      },
      {
        question: 'Can I pause sold-out items quickly?',
        answer:
          'Yes. Update stock quantities or toggle items out of stock in seconds from your mobile or web dashboard — free to start.',
      },
    ],
  },
  {
    slug: 'hair',
    businessTypeId: 'hair-extensions',
    shortLabel: 'Hair, Wigs & Extensions',
    metaTitle: 'Online Store Builder for Hair & Wig Vendors in Nigeria | Baci',
    metaDescription:
      'Sell wigs, bundles, closures, and frontals online with length and texture variants plus verified Naira checkout on Baci.',
    heroEyebrow: 'Baci for Hair, Wigs & Extensions',
    heroTitle: 'Showcase wigs & bundles by length, lace & texture',
    heroSubtitle:
      'Give hair buyers a luxury storefront where they can choose inches, density, and lace type and pay securely in seconds.',
    sampleStoreName: 'Velvet Crown Hair',
    painPoints: [
      'Quoting prices for 12" to 30" lengths manually in every single DM',
      'Buyers wanting to see clear photos and lace details before paying',
      'Managing ready-to-ship units alongside custom wig orders',
    ],
    features: [
      {
        title: 'Length, lace & texture pricing',
        description:
          'Set exact prices for every inch length, frontal size, and texture on a single clean product page.',
      },
      {
        title: 'Luxury mobile presentation',
        description:
          'High-resolution galleries that make your wigs and bundles look as premium as they are.',
      },
      {
        title: 'Verified Naira checkout',
        description:
          'Build buyer trust on high-ticket hair orders with smooth bank transfer and card payments.',
      },
      {
        title: 'Simple WhatsApp & Instagram sharing',
        description:
          'Send direct product links from your Status or bio straight to checkout.',
      },
    ],
    faqs: [
      {
        question: 'Can I price different wig lengths on the same product page?',
        answer:
          'Yes. Add length, density, or lace options as variants so each combination shows its exact price and availability.',
      },
      {
        question: 'How long does it take to preview my hair store?',
        answer:
          'Less than 2 minutes — enter your brand name to see a live preview accessible to local and diaspora shoppers worldwide.',
      },
    ],
  },
];

export function getPlatformVerticalPage(
  slug: string
): PlatformVerticalPage | undefined {
  return PLATFORM_VERTICAL_PAGES.find((page) => page.slug === slug);
}

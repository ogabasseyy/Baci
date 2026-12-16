import type { JsonLdGraphData, JsonLdGraphNode } from '@/lib/json-ld-types';

const SCHEMA_CONTEXT = 'https://schema.org';

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function buildProviderRef(merchantName: string, storeBaseUrl: string) {
  const baseUrl = trimTrailingSlash(storeBaseUrl);
  return {
    '@type': 'Organization',
    '@id': `${baseUrl}/#online-store`,
    name: merchantName,
    url: baseUrl,
  };
}

function buildAreaServed(country?: string | null, includeLagos = false) {
  const countryCode = country?.trim() || 'NG';
  const countryNode = { '@type': 'Country', name: countryCode };
  if (includeLagos && countryCode.toUpperCase() === 'NG') {
    return [{ '@type': 'City', name: 'Lagos' }, countryNode];
  }
  return countryNode;
}

function buildFaqNode(
  id: string,
  items: ReadonlyArray<{ question: string; answer: string }>
): JsonLdGraphNode {
  return {
    '@type': 'FAQPage',
    '@id': id,
    mainEntity: items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    })),
  };
}

export const REPAIRS_TRUST_FAQ_ITEMS = [
  {
    question: 'Do I get a repair quote before work starts?',
    answer:
      'Yes. Browse listed device repair quotes online or confirm diagnosis and parts availability with support before any paid repair work begins.',
  },
  {
    question:
      'How should I prepare my device and personal data before a repair?',
    answer:
      'Back up important photos, messages, and files before handing over your device for diagnostics or repair, and remove personal data before handing over any end-of-life device.',
  },
  {
    question: 'What happens if a device is beyond repair?',
    answer:
      'Contact support before bringing an end-of-life device to the store to confirm whether collection is available, which devices are accepted, and how disposal is handled.',
  },
] as const;

export const SWAP_FAQ_ITEMS = [
  {
    question: 'What determines my final swap or trade-in value?',
    answer:
      'Final trade-in value depends on the exact model, storage size, screen condition, battery health, camera condition, accessories, repair history, and whether the device powers on normally. Final credit is confirmed after physical inspection.',
  },
  {
    question: 'How should I prepare my device before submitting a swap?',
    answer:
      'Back up your data, remove personal accounts where possible, clean the device, and keep the charger, receipt, or box available if you have them.',
  },
] as const;

export const IMEI_CHECK_FAQ_ITEMS = [
  {
    question: 'How do I find my phone IMEI number before checking?',
    answer:
      'Dial *#06# on your phone, or read the exact 15-digit IMEI from device settings, the SIM tray, or the original retail box.',
  },
  {
    question:
      'What should I verify with an IMEI check before paying for a phone?',
    answer:
      'Compare the reported model with the phone you are inspecting and review available blacklist indicators, carrier locks, network status, model region, and warranty signals alongside physical checks of the screen, battery, biometrics, cameras, charging port, and proof of ownership.',
  },
] as const;

export function buildRepairsServiceSchema(input: {
  merchantName: string;
  isOgabassey: boolean;
  storeBaseUrl: string;
  repairsUrl: string;
  country?: string | null;
}): JsonLdGraphData {
  const repairsUrl = trimTrailingSlash(input.repairsUrl);
  const serviceName = input.isOgabassey
    ? 'Ogabassey Repair Service'
    : `${input.merchantName} Device Repair Service`;

  return {
    '@context': SCHEMA_CONTEXT,
    '@graph': [
      {
        '@type': 'Service',
        '@id': `${repairsUrl}#repair-service`,
        name: serviceName,
        serviceType: 'Consumer Electronics Repair',
        description:
          'Diagnostics, screen and battery replacements, and component repairs for smartphones, laptops, tablets, and gaming consoles with upfront quotes before work begins.',
        url: repairsUrl,
        provider: buildProviderRef(input.merchantName, input.storeBaseUrl),
        areaServed: buildAreaServed(input.country, input.isOgabassey),
      },
      buildFaqNode(`${repairsUrl}#faq`, REPAIRS_TRUST_FAQ_ITEMS),
    ],
  };
}

export function buildSwapPageSchema(input: {
  merchantName: string;
  isOgabassey: boolean;
  storeBaseUrl: string;
  swapUrl: string;
  country?: string | null;
}): JsonLdGraphData {
  const baseUrl = trimTrailingSlash(input.storeBaseUrl);
  const swapUrl = trimTrailingSlash(input.swapUrl);

  return {
    '@context': SCHEMA_CONTEXT,
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        '@id': `${swapUrl}#breadcrumb`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: input.merchantName,
            item: baseUrl,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Swap & Trade-In',
            item: swapUrl,
          },
        ],
      },
      {
        '@type': 'Service',
        '@id': `${swapUrl}#swap-service`,
        name: `${input.merchantName} Swap & Trade-In`,
        serviceType: 'Device Trade-In and Upgrade Valuation',
        description:
          'Trade in an eligible phone, laptop, console, or tablet, keep working electronics in circulation, and put confirmed device value toward your next upgrade.',
        url: swapUrl,
        provider: buildProviderRef(input.merchantName, baseUrl),
        areaServed: buildAreaServed(input.country, input.isOgabassey),
      },
      buildFaqNode(`${swapUrl}#faq`, SWAP_FAQ_ITEMS),
    ],
  };
}

export function buildImeiCheckPageSchema(input: {
  merchantName: string;
  isOgabassey: boolean;
  storeBaseUrl: string;
  imeiCheckUrl: string;
  country?: string | null;
}): JsonLdGraphData {
  const baseUrl = trimTrailingSlash(input.storeBaseUrl);
  const imeiCheckUrl = trimTrailingSlash(input.imeiCheckUrl);
  const provider = buildProviderRef(input.merchantName, baseUrl);

  return {
    '@context': SCHEMA_CONTEXT,
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        '@id': `${imeiCheckUrl}#breadcrumb`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: input.merchantName,
            item: baseUrl,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Phone IMEI Check',
            item: imeiCheckUrl,
          },
        ],
      },
      {
        '@type': 'WebApplication',
        '@id': `${imeiCheckUrl}#imei-checker`,
        name: `${input.merchantName} Phone IMEI Check & Verification`,
        applicationCategory: 'UtilitiesApplication',
        operatingSystem: 'Any',
        url: imeiCheckUrl,
        description:
          'Verify phone IMEI identity, blacklist indicators, carrier locks, and model status before buying, swapping, repairing, or reselling a phone.',
        provider,
      },
      {
        '@type': 'Service',
        '@id': `${imeiCheckUrl}#imei-verification-service`,
        name: `${input.merchantName} Phone IMEI Verification`,
        serviceType: 'Device IMEI Identity and Blacklist Verification',
        url: imeiCheckUrl,
        provider,
        areaServed: buildAreaServed(input.country, input.isOgabassey),
      },
      buildFaqNode(`${imeiCheckUrl}#faq`, IMEI_CHECK_FAQ_ITEMS),
    ],
  };
}

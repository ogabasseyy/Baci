import type { JsonLdGraphData } from '@/lib/json-ld-types';

const SCHEMA_CONTEXT = 'https://schema.org';

const IMEI_CHECK_FAQ_ITEMS = [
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

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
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
  const countryCode = input.country?.trim() || 'NG';
  const areaServed =
    input.isOgabassey && countryCode.toUpperCase() === 'NG'
      ? [
          { '@type': 'City', name: 'Lagos' },
          { '@type': 'Country', name: countryCode },
        ]
      : { '@type': 'Country', name: countryCode };
  const provider = {
    '@type': 'Organization',
    '@id': `${baseUrl}/#online-store`,
    name: input.merchantName,
    url: baseUrl,
  };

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
        areaServed,
      },
      {
        '@type': 'FAQPage',
        '@id': `${imeiCheckUrl}#faq`,
        mainEntity: IMEI_CHECK_FAQ_ITEMS.map((item) => ({
          '@type': 'Question',
          name: item.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.answer,
          },
        })),
      },
    ],
  };
}

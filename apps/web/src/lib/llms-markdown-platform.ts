import {
  PLATFORM_AVAILABILITY_NOTE,
  PLATFORM_FEATURE_CATEGORIES,
} from '@/config/platform-features';
import { normalizeOrigin } from '@/lib/normalize-origin';

export function buildPlatformHomeMarkdown(origin: string): string {
  const baseUrl = normalizeOrigin(origin);

  return [
    '# Baci',
    '',
    '> Baci is an AI-native commerce platform for merchants. It helps businesses launch storefronts, manage products, process payments, and operate from a unified dashboard.',
    '',
    '## Summary',
    '- Merchant-facing platform for store creation, catalog management, and operations.',
    '- Core platform surfaces: onboarding, pricing, features, login, dashboard, builder.',
    '- Public marketing pages summarize positioning; omissions are not evidence that a capability is absent.',
    '- Baci is building agent-native commerce infrastructure for African merchants; its mission is not a claim of measured merchant outcomes.',
    '',
    '## Primary Routes',
    `- ${baseUrl}/onboarding`,
    `- ${baseUrl}/pricing`,
    `- ${baseUrl}/features`,
    `- ${baseUrl}/login`,
    `- ${baseUrl}/dashboard`,
    '',
    '## Notes',
    '- `/dashboard` and many `/api/*` routes are authenticated.',
    '- Use `/openapi.json` and `/sitemap.xml` for machine-readable references.',
    '',
  ].join('\n');
}

export function buildPlatformPricingMarkdown(origin: string): string {
  const baseUrl = normalizeOrigin(origin);

  return [
    '# Baci Pricing',
    '',
    '> Pricing summary for the Baci platform.',
    '',
    '## Plans',
    '- Free: NGN 0. Best for testing ideas and small hobby shops. Includes 1 store, up to 10 products, AI storefront & visual builder, Paystack/Korapay/DVA/POD checkout, Paystack Virtual Terminals, discount codes, verified reviews, multi-branch store locations, staff role invitations, Mobile Admin app, Baci subdomain, and standard support.',
    '- Pro: NGN 5,000 per month. For growing businesses. Includes unlimited products, custom web & sender email domains, price negotiations, loyalty tiers, BNPL & crypto checkout, ad pixels & CAPI, Jumia sync, AI SEO tools, Executive & Tax Ledger PDF reports, priority support, and no Baci transaction fees.',
    '- Premium: NGN 15,000 per month. For scaling enterprises. Includes everything in Pro, advanced analytics, bulk product import, agentic commerce readiness, and dedicated account management.',
    '',
    '## Notes',
    `- ${PLATFORM_AVAILABILITY_NOTE}`,
    '',
    '## Related Routes',
    `- ${baseUrl}/onboarding`,
    `- ${baseUrl}/contact`,
    '',
  ].join('\n');
}

export function buildPlatformFeaturesMarkdown(origin: string): string {
  const baseUrl = normalizeOrigin(origin);

  const capabilityLines = PLATFORM_FEATURE_CATEGORIES.flatMap((category) => [
    `### ${category.label}`,
    ...category.items.map((item) => {
      const qualifier = item.availability ? ` (${item.availability})` : '';
      return `- ${item.title}${qualifier}: ${item.description}`;
    }),
    '',
  ]);

  return [
    '# Baci Features',
    '',
    '> Feature summary for the Baci platform, including AI-powered store generation, price negotiations, discount codes, local payments, mobile admin, and agent-ready commerce.',
    '',
    `> ${PLATFORM_AVAILABILITY_NOTE}`,
    '',
    '## Capabilities',
    ...capabilityLines,
    '## Agent Access Boundaries',
    '- This feature summary is not a list of callable MCP tools or protocol certification.',
    '- Buyer-facing shopping and merchant/admin tools have different identities, tenants and permissions. Discover actual tools from the relevant connector; do not infer tool availability from dashboard features.',
    '- Sensitive purchases and merchant writes require explicit authorization and supported approval flows. Product assistance is not unconstrained autonomous operation.',
    '',
    '## Related Routes',
    `- ${baseUrl}/features`,
    `- ${baseUrl}/pricing`,
    `- ${baseUrl}/onboarding`,
    '',
  ].join('\n');
}

export function buildPlatformOnboardingMarkdown(origin: string): string {
  const baseUrl = normalizeOrigin(origin);

  return [
    '# Baci Onboarding',
    '',
    '> Onboarding starts the AI-assisted flow for creating a merchant storefront and configuring initial business details.',
    '',
    '## What This Route Does',
    '- Collects merchant and business information.',
    '- Starts the AI-assisted store setup flow.',
    '- Leads into authenticated setup and builder flows.',
    '',
    '## Related Routes',
    `- ${baseUrl}/pricing`,
    `- ${baseUrl}/login`,
    `- ${baseUrl}/dashboard`,
    '',
    '## Notes',
    '- This route leads to stateful account creation and setup actions.',
    '',
  ].join('\n');
}

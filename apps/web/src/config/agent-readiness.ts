export { OGABASSEY_AGENT_DISCOVERY_LINK_HEADER } from './agent-discovery-link-header';

export const AGENT_READINESS_CACHE_CONTROL =
  'public, max-age=3600, s-maxage=3600';

export const BACI_AGENT_SKILL_DESCRIPTION =
  'Use when browsing, searching, comparing products, checking availability or delivery estimates, or preparing a guest cart on a Baci-powered storefront via agent-commerce and MCP discovery.';

export interface AgentSkillOptions {
  isOgabassey?: boolean;
  repairsEnabled?: boolean;
  storeName?: string;
}

export function buildAgentSkillDescription(
  storeName?: string,
  options: { mcpEnabled?: boolean } = {}
): string {
  const mcpEnabled = options.mcpEnabled ?? true;
  const discoverySuffix = mcpEnabled
    ? 'via agent-commerce and MCP discovery.'
    : 'via agent-commerce discovery.';
  const trimmed = storeName?.trim();
  if (!trimmed) {
    return mcpEnabled
      ? BACI_AGENT_SKILL_DESCRIPTION
      : `Use when browsing, searching, comparing products, checking availability or delivery estimates, or preparing a guest cart on a Baci-powered storefront ${discoverySuffix}`;
  }

  return `Use when browsing, searching, comparing products, checking availability or delivery estimates, or preparing a guest cart on ${trimmed} ${discoverySuffix}`;
}

export const BACI_AGENT_SKILL_PATH =
  '/.well-known/agent-skills/baci-storefront/SKILL.md';

const OGABASSEY_ORIGIN =
  process.env.OGABASSEY_AGENT_ORIGIN?.trim() || 'https://ogabassey.com';
const DEFAULT_MCP_ORIGIN = 'https://mcp.ogabassey.com';

export const BACI_MCP_SERVER_URL =
  process.env.MCP_PUBLIC_SERVER_URL?.trim() ||
  process.env.NEXT_PUBLIC_MCP_SERVER_URL?.trim() ||
  `${DEFAULT_MCP_ORIGIN}/mcp`;
export const BACI_MCP_HEALTH_URL =
  process.env.MCP_PUBLIC_HEALTH_URL?.trim() ||
  process.env.NEXT_PUBLIC_MCP_HEALTH_URL?.trim() ||
  `${DEFAULT_MCP_ORIGIN}/health`;

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '') || OGABASSEY_ORIGIN;
}

function isOgabasseyOrigin(origin: string): boolean {
  try {
    const hostname = new URL(origin).hostname
      .toLowerCase()
      .replace(/^www\./, '');
    return hostname === 'ogabassey.com';
  } catch {
    return false;
  }
}

export function buildAgentSkillMarkdown(
  baseUrl: string,
  options: AgentSkillOptions = {}
): string {
  const storefrontOrigin = normalizeBaseUrl(baseUrl);
  const isOgabassey =
    options.isOgabassey ?? isOgabasseyOrigin(storefrontOrigin);
  const explicitStoreName =
    options.storeName?.trim() || (isOgabassey ? 'Ogabassey' : undefined);
  const storeDisplayName = explicitStoreName || 'this Baci-powered storefront';
  const repairsEnabled = options.repairsEnabled ?? true;
  const description = buildAgentSkillDescription(explicitStoreName, {
    mcpEnabled: isOgabassey,
  });

  const llmGuideUrl = `${storefrontOrigin}/llms.txt`;
  const llmFullGuideUrl = `${storefrontOrigin}/llms-full.txt`;
  const ucpProfileUrl = `${storefrontOrigin}/.well-known/ucp`;
  const acpProfileUrl = `${storefrontOrigin}/.well-known/acp.json`;
  const agentCommerceUrl = `${storefrontOrigin}/agent-commerce.json`;
  const openApiUrl = `${storefrontOrigin}/openapi.json`;
  const mcpServerCardUrl = `${storefrontOrigin}/.well-known/mcp/server-card.json`;
  const agentRepairsFeedUrl = `${storefrontOrigin}/feeds/agent-repairs.jsonl`;

  const discoveryLines = [
    `- Storefront origin: ${storefrontOrigin}`,
    `- LLM guide: ${llmGuideUrl}`,
    `- Full LLM guide: ${llmFullGuideUrl}`,
    `- UCP profile: ${ucpProfileUrl}`,
    `- ACP profile: ${acpProfileUrl}`,
    `- Agent commerce manifest: ${agentCommerceUrl}`,
    ...(isOgabassey
      ? [
          `- OpenAPI description: ${openApiUrl}`,
          `- MCP server card: ${mcpServerCardUrl}`,
        ]
      : []),
    ...(repairsEnabled
      ? [`- Repairs services feed: ${agentRepairsFeedUrl}`]
      : []),
    ...(isOgabassey ? [`- MCP server: ${BACI_MCP_SERVER_URL}`] : []),
  ];

  const safetyLines = [
    '- Read catalog, product, policy, and availability information before taking actions.',
    ...(isOgabassey
      ? [
          '- Use update_ogabassey_guest_cart only when the user asks to add, change or remove a specific product. Reuse the returned cart token for the same guest cart; quantities are absolute totals.',
        ]
      : []),
    '- Do not submit checkout, payment, account, wallet, or order-management actions.',
    '- Use the current storefront host as canonical when resolving product and cart URLs.',
    ...(repairsEnabled
      ? [
          "- For device repairs, read the repairs services feed and link users to the storefront /repairs pages; do not attempt to book a repair on the user's behalf.",
        ]
      : []),
  ];

  const heading = explicitStoreName
    ? `# ${explicitStoreName} Storefront Agent Skill`
    : '# Baci Storefront Agent Skill';

  const mcpToolsSection = isOgabassey
    ? `
## Useful MCP Tools

- search_products: search product names, categories, brands, conditions, and price ranges.
- prepare_storefront_cart_link: prepare a website cart link without saving a server cart.
- update_ogabassey_guest_cart: persist an Ogabassey guest cart without login; use quantity 0 to remove a line. Transfer the returned cart URL to website guest checkout; saving customer information there is optional.
- get_product: fetch detailed product information by product_id or exact product_name.
- get_product_variants: fetch available colors, storage options, SIM options, and condition offers.
- get_store_info: answer contact, shipping, returns, payment, general, and policy questions.
- browse_categories: list available catalog categories.
- get_brands: list available brands, optionally filtered by category.
- get_delivery_fee_info: request live GIG estimates with city/state, selected product IDs, quantities and exact variant IDs. Ask for confirmed packed weight per-unit when catalog weight is unavailable; never invent weight or rates. Without shipment items, explain the delivery policy. Confirm final fee and timing at checkout; do not book delivery.
`
    : '';

  return `---
name: baci-storefront
description: ${JSON.stringify(description)}
---

${heading}

## When to Use

Use when helping a user browse, search, compare, check availability or delivery estimates, or buy from ${storeDisplayName}. Do not use for merchant admin, dashboard mutations, or autonomous payment submission.

## Discovery

${discoveryLines.join('\n')}

## Safety

${safetyLines.join('\n')}
${mcpToolsSection}`;
}

export const BACI_AGENT_SKILL_MARKDOWN = buildAgentSkillMarkdown(
  OGABASSEY_ORIGIN,
  { isOgabassey: true, repairsEnabled: true, storeName: 'Ogabassey' }
);

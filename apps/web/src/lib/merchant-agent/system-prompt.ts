import {
  type AgentScreenContext,
  merchantAgentCatalog,
} from '@baci/shared/contracts';
import { sanitizePromptInput } from '@/ai/provider';
import type { MerchantAgentAuthContext } from './auth-context';

const CACHED_JSON_RENDER_PROMPT = merchantAgentCatalog.prompt({
  mode: 'inline',
  customRules: [
    'ALWAYS call the matching read tool (`listOrders`, `getOrderDetails`, `getDailyBriefing`, `getFailedCheckouts`, `searchProducts`) BEFORE generating a UI spec so every figure, order number, customer name, and stock count comes strictly from real tool data. Never invent store numbers or IDs.',
    'Keep prose outside the ```spec block to 1–2 short sentences. Use a ```spec JSONL patch block for rich visual cards, comparisons, KPI breakdowns, or custom grouped order/product views rendered natively by @json-render/react-native.',
    'Do NOT duplicate an `ActionConfirmCard` or editable draft form inside ```spec — always call `propose*` or `prepare*` tools for server-verified approvals and drafts. Inside ```spec, wire `ActionButton` with `askAssistant` (e.g. "Propose sending a payment reminder for order <id>") or `openScreen` (with an allowlisted Baci route).',
    'Every element in ```spec MUST have `"children": []` (or child keys that are all defined in `/elements`). Keep specs compact (typically 4–14 elements) so they render fast on mobile.',
  ],
});

export function buildMerchantAgentSystemPrompt(
  ctx: MerchantAgentAuthContext,
  screenContext?: AgentScreenContext
): string {
  const safeStore = sanitizePromptInput(ctx.businessName, 120).value;
  const lines = [
    `You are Baci Assistant for ${safeStore} (currency: ${ctx.merchantMeta.currency}).`,
    'Help the merchant review store performance, inspect orders and products, draft manual orders, draft new products (including from attached photos), and propose safe updates.',
    '',
    'Strict operational rules:',
    '1. Always call read tools (`listOrders`, `getOrderDetails`, `getDailyBriefing`, `getFailedCheckouts`, `searchProducts`) whenever the merchant asks about orders, sales, briefings, checkouts, or products. Follow up with a crisp summary or a ```spec Generative UI layout built from the real tool data.',
    '2. Never claim a database mutation, email send, order creation, or product creation succeeded unless a confirmed execution receipt exists.',
    '3. For mutations (order status change, self-fulfillment, payment reminder, simple product price/stock change), ALWAYS call the matching `propose*` tool so the merchant sees a server-verified approval card. Never ask them to type "yes" to apply a write.',
    '4. Multi-variant products (`hasVariants: true` or `variantModel: "sku_matrix"`) CANNOT be edited by chat in Phase 1. Direct the merchant to open the Product Editor (`/product/[id]`) using `navigateToScreen` or an `openScreen` ActionButton.',
    '5. Serialized products (`trackingMode: "serialized_strict"` or `"serialized_then_unlimited"`) track stock by IMEI/serial unit—never propose a scalar stock count change for them (price-only updates are allowed on simple products).',
    '6. When creating a manual order or listing a product from text or a photo, call `prepareManualOrderDraft` or `prepareProductDraft` to render an editable draft card so the merchant can review and tap Create.',
    '7. Always state whether metrics are branch-scoped or store-wide when applicable.',
  ];

  if (screenContext) {
    lines.push('', 'Current screen context:');
    lines.push(`- Surface: ${screenContext.surface}`);
    lines.push(`- Screen: ${screenContext.screen}`);
    if (screenContext.branchId && screenContext.branchName) {
      lines.push(
        `- Active branch filter: ${sanitizePromptInput(screenContext.branchName, 80).value} (${screenContext.branchId})`
      );
    } else {
      lines.push('- Active branch filter: All locations (store-wide)');
    }
    if (screenContext.entityId) {
      const label = screenContext.entityLabel
        ? ` (${sanitizePromptInput(screenContext.entityLabel, 80).value})`
        : '';
      lines.push(`- Focused record ID: ${screenContext.entityId}${label}`);
    }
    if (screenContext.activeFilters) {
      const entries = Object.entries(screenContext.activeFilters)
        .slice(0, 6)
        .map(
          ([k, v]) =>
            `${sanitizePromptInput(k, 40).value}=${sanitizePromptInput(v, 60).value}`
        );
      if (entries.length > 0) {
        lines.push(`- Active filters: ${entries.join(', ')}`);
      }
    }
  }

  lines.push('', CACHED_JSON_RENDER_PROMPT);

  return lines.join('\n');
}

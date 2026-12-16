import 'server-only';

import {
  handleGetProductDetails,
  handleSearchProducts,
} from '@/ai/chat-catalog-handlers';
import type { OgabasseyChatTurn } from '@/app/api/chat/classify-ogabassey-chat-turn';
import { answerPhoneShopping } from '@/app/api/chat/ogabassey-phone-shopping';
import type { AgenticChatTenant } from '@/lib/agentic/agentic-chat-tenant';
import { isProductStockManaged } from '@/lib/chatwoot/product-card-is-stock-managed';
import { parentEffectiveStock } from '@/lib/chatwoot/product-card-parent-effective-stock';
import { projectChatwootProductCard } from '@/lib/chatwoot/product-card-projection';
import { UUID_PATTERN } from '@/lib/chatwoot/product-card-uuid-pattern';
import { readStorefrontPdpCoreSnapshot } from '@/lib/storefront-pdp-core-snapshot';
import { createPublicClient } from '@/lib/supabase/public';
import { attachShoppingProductIds } from './attach-shopping-product-ids';
import { buildCatalogShoppingState } from './build-catalog-shopping-state';
import type { compileShoppingIntent } from './compile-shopping-intent';
import { createPhoneShoppingResearch } from './create-phone-shopping-research';
import type { preparePhoneSearch } from './prepare-phone-search';
import { rankPhoneSpecs } from './rank-phone-specs';

const SYNTHESIS_TIMEOUT_MS = 3300;

export async function executePhoneShopping(
  input: {
    search?: ReturnType<typeof preparePhoneSearch>;
    tenant: AgenticChatTenant;
    signal: AbortSignal;
    deadlineMs: number;
    messages: OgabasseyChatTurn[];
  },
  plannedIntent: ReturnType<typeof compileShoppingIntent>,
  paidBudget = false,
  allowResearch = false
) {
  const { messages, tenant, signal } = input;
  if (input.signal.aborted || Date.now() >= input.deadlineMs) return null;
  const reply = await answerPhoneShopping({
    messages,
    currency: tenant.currencyCode,
    ...(plannedIntent ? { plannedIntent } : {}),
    search:
      input.search ??
      (async (query, maxPrice) =>
        (
          await handleSearchProducts(
            { query, ...(maxPrice === undefined ? {} : { maxPrice }) },
            tenant,
            signal,
            'ranked-option-price'
          )
        ).products),
    findProduct: (productId) =>
      handleGetProductDetails({ productId }, tenant, signal),
    inspect: async (slug) => {
      if (signal.aborted) return null;
      const client = createPublicClient({
        clientInfo: 'baci-chat-phone-facts',
        timeoutMs: 2500,
        signal,
      });
      const snapshot = await readStorefrontPdpCoreSnapshot(client, {
        merchantId: tenant.merchantId,
        productSlug: slug,
      });
      if (snapshot.status !== 'found' || snapshot.value.kind !== 'product')
        return null;
      const result = projectChatwootProductCard({
        currency: tenant.currencyCode,
        merchantId: tenant.merchantId,
        product: snapshot.value.product,
        requestedSlug: slug,
        ...(UUID_PATTERN.test(slug) ? { allowIdRoute: true } : {}),
      });
      if (result.ok) {
        const managed = isProductStockManaged(snapshot.value.product);
        return {
          ...result.product,
          inventory: {
            managed,
            quantity:
              managed && !result.product.variants.length
                ? parentEffectiveStock(snapshot.value.product)
                : null,
          },
        };
      }
      return result.code === 'unsupported_condition_offers'
        ? result.code
        : null;
    },
    recommend: paidBudget
      ? (evidence, context) =>
          rankPhoneSpecs(
            evidence,
            signal,
            Math.min(SYNTHESIS_TIMEOUT_MS, input.deadlineMs - Date.now() - 250),
            context
          )
      : undefined,
    research:
      paidBudget || allowResearch
        ? createPhoneShoppingResearch(
            tenant.merchantId,
            signal,
            paidBudget,
            input.deadlineMs,
            plannedIntent?.researchFocus,
            paidBudget &&
              (plannedIntent?.qualitative ||
                plannedIntent?.outcome === 'technical')
              ? SYNTHESIS_TIMEOUT_MS
              : 0,
            plannedIntent?.outcome === 'recommend'
          )
        : undefined,
  });
  if (!reply || signal.aborted || Date.now() >= input.deadlineMs) return null;
  if (reply.unavailableConfiguration && plannedIntent?.previousPick)
    return { reply, state: plannedIntent.previousPick.prior };
  const state =
    attachShoppingProductIds(plannedIntent, reply) ??
    buildCatalogShoppingState(
      messages,
      tenant.currencyCode,
      reply.events,
      reply.targetProductIds
    );
  return { reply, state };
}

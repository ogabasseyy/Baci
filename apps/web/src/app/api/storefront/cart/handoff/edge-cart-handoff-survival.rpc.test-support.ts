import { hashHandoffToken } from '@/lib/cart/handoff-token';
import {
  CART_ID,
  CHECKOUT_SESSION_ID,
  DEST_GRANT_ID,
  FUTURE_ISO,
  MERCHANT_ID,
  SOURCE_GRANT_ID,
  survivalStore,
} from './edge-cart-handoff-survival.test-support';

function buildRawState() {
  return {
    cartId: CART_ID,
    checkoutExpiresAt: null,
    checkoutSessionId: null,
    currency: 'NGN',
    expiresAt: FUTURE_ISO,
    lines: survivalStore.lines.map((line) => ({
      assuranceEnabled: false,
      assuranceRateBps: null,
      available: true,
      compareAtUnitPriceMinor: null,
      condition: line.condition,
      id: line.id,
      maxQuantity: 10,
      negotiatedUnitPriceMinor: null,
      negotiationStatus: null,
      options: line.options,
      productId: line.productId,
      productName: 'iPhone 16 Pro Max',
      productSlug: 'iphone-16-pro-max',
      quantity: line.quantity,
      unavailableReason: null,
      unitPriceMinor: line.unitPriceMinor,
      variantId: line.variantId,
      voucherAwardId: null,
      voucherToken: null,
    })),
    merchantId: MERCHANT_ID,
    state: 'active',
    updatedAt: '2026-11-30T06:00:00.000Z',
    version: survivalStore.cartVersion,
  };
}

export function executeMockSurvivalRpc(
  name: string,
  args?: Record<string, unknown>
) {
  switch (name) {
    case 'resolve_storefront_auth_merchant':
    case 'resolve_storefront_cart_preview_merchant':
      return {
        data: [
          {
            business_name: 'Ogabassey',
            custom_domain: 'ogabassey.com',
            id: MERCHANT_ID,
            is_published: true,
            slug: 'ogabassey',
          },
        ],
        error: null,
      };
    case 'commerce_cart_create': {
      const first =
        ((args?.p_lines as Record<string, unknown>[]) ?? [])[0] ?? {};
      const item = (first.item as Record<string, unknown>) ?? {};
      survivalStore.cartVersion = 1;
      survivalStore.lines = [
        {
          condition: 'new',
          id: '99999999-9999-4999-8999-999999999999',
          options: (item.options as Record<string, string>) ?? {},
          productId: String(item.productId),
          quantity: Number(first.quantity ?? 1),
          unitPriceMinor: 185000000,
          variantId: String(item.variantId),
        },
      ];
      return {
        data: {
          currentVersion: survivalStore.cartVersion,
          grantId: SOURCE_GRANT_ID,
          ok: true,
          operationId: args?.p_operation_id,
          replayed: false,
          state: buildRawState(),
          warnings: [],
        },
        error: null,
      };
    }
    case 'commerce_cart_mutate': {
      const cmd = (args?.p_command as Record<string, unknown>) ?? {};
      if (cmd.type === 'set_quantity') {
        survivalStore.cartVersion += 1;
        const lineId = String(cmd.lineId ?? '');
        survivalStore.lines = survivalStore.lines.map((line) =>
          line.id === lineId
            ? { ...line, quantity: Number(cmd.quantity) }
            : line
        );
      }
      return {
        data: {
          currentVersion: survivalStore.cartVersion,
          ok: true,
          operationId: args?.p_operation_id,
          replayed: false,
          state: buildRawState(),
          warnings: [],
        },
        error: null,
      };
    }
    case 'commerce_cart_grant_operations':
      return {
        data: {
          allowedOperations: [
            'add',
            'set_quantity',
            'remove',
            'clear',
            'replace',
            'set_assurance',
            'set_negotiated_price',
          ],
          grantExpiresAt: FUTURE_ISO,
          ok: true,
        },
        error: null,
      };
    case 'commerce_cart_issue_handoff': {
      const id = String(args?.p_handoff_id);
      survivalStore.handoff = {
        consumed: false,
        id,
        tokenHash: String(args?.p_token_hash),
      };
      return {
        data: {
          handoff: { expiresAt: FUTURE_ISO, id },
          ok: true,
          replayed: false,
        },
        error: null,
      };
    }
    case 'commerce_cart_handoff_merchant': {
      const token = String(args?.p_token ?? '');
      const matches =
        survivalStore.handoff &&
        args?.p_handoff_id === survivalStore.handoff.id &&
        hashHandoffToken(token) === survivalStore.handoff.tokenHash;
      return { data: matches ? MERCHANT_ID : null, error: null };
    }
    case 'commerce_cart_preview_handoff':
      return {
        data: {
          expiresAt: FUTURE_ISO,
          merchant: { id: MERCHANT_ID, slug: 'ogabassey' },
          ok: true,
          snapshot: buildRawState(),
          status: survivalStore.handoff?.consumed ? 'consumed' : 'pending',
          warnings: [],
        },
        error: null,
      };
    case 'commerce_cart_redeem_handoff': {
      if (
        !survivalStore.handoff ||
        args?.p_handoff_id !== survivalStore.handoff.id ||
        args?.p_token_hash !== survivalStore.handoff.tokenHash
      ) {
        return { data: { code: 'not_found', ok: false }, error: null };
      }
      if (survivalStore.handoff.consumed) {
        return { data: { code: 'handoff_consumed', ok: false }, error: null };
      }
      survivalStore.handoff.consumed = true;
      return {
        data: {
          choice: 'connect',
          grantExpiresAt: FUTURE_ISO,
          grantId: DEST_GRANT_ID,
          ok: true,
          replayed: false,
          state: buildRawState(),
          warnings: [],
        },
        error: null,
      };
    }
    case 'commerce_cart_prepare_checkout': {
      const l = survivalStore.lines[0];
      return {
        data: {
          currentVersion: survivalStore.cartVersion,
          databaseNow: '2026-11-30T06:01:00.000Z',
          grantExpiresAt: FUTURE_ISO,
          ok: true,
          replayed: false,
          sessionExpiresAt: FUTURE_ISO,
          snapshot: {
            cartId: CART_ID,
            cartVersion: survivalStore.cartVersion,
            checkoutSessionId: CHECKOUT_SESSION_ID,
            estimates: {
              currency: 'NGN',
              lineCount: 1,
              subtotalMinor: l.unitPriceMinor * l.quantity,
              unavailableCount: 0,
            },
            generation: 1,
            lines: [
              {
                assuranceRate: null,
                available: true,
                condition: l.condition,
                effectiveUnitPriceMinor: l.unitPriceMinor,
                hasAssurance: false,
                id: l.id,
                lastUnitPriceMinor: l.unitPriceMinor,
                manageStock: true,
                negotiatedUnitPriceMinor: null,
                negotiationInvalidated: false,
                negotiationStatus: null,
                options: l.options,
                priceChanged: false,
                productId: l.productId,
                quantity: l.quantity,
                stockQty: 10,
                unavailableReason: null,
                validatedUnitPriceMinor: l.unitPriceMinor,
                variantId: l.variantId,
                voucherAwardId: null,
                voucherToken: null,
              },
            ],
            merchantId: MERCHANT_ID,
          },
        },
        error: null,
      };
    }
    default:
      throw new Error(`Unhandled RPC in survival test: ${name}`);
  }
}

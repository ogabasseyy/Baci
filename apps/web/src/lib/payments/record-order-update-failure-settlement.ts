import type { SupabaseClient } from '@supabase/supabase-js';
import { ogabasseyKora } from '@/lib/payments/ogabassey-kora';
import { resolveOrderGiglSettlementRpc } from '@/lib/payments/resolve-order-gigl-settlement-rpc';
import {
  resolveSettlementRpcRouting,
  type SettlementRpcRouting,
} from '@/lib/payments/resolve-settlement-rpc-routing';
import {
  extractVerifiedGatewayFeeNgn,
  type SupportedGateway,
} from '@/lib/payments/verified-gateway-fee';
import { calculatePlatformFee } from '@/lib/paystack';

export type OrderUpdateFailureSettlementResult =
  | { kind: 'recorded' }
  | { kind: 'economics_load_failed'; error: unknown }
  | { kind: 'settlement_failed'; error: unknown };

type RecordOrderUpdateFailureSettlementArgs = {
  gateway: SupportedGateway;
  gatewayResponse: unknown;
  merchantId: string;
  orderId: string | null;
  platformFee: number | null | undefined;
  reference: string;
  gatewayReference: string | null | undefined;
  grossAmount: number;
  supabase: SupabaseClient;
};

/**
 * Idempotent settlement fallback when gateway payment succeeded but the order
 * completion flip failed. Selects GIGL vs legacy settlement RPC from order
 * economics so retention metadata stays correct on redelivery.
 */
export async function recordOrderUpdateFailureSettlement(
  args: RecordOrderUpdateFailureSettlementArgs
): Promise<OrderUpdateFailureSettlementResult> {
  if (
    args.gateway === 'korapay' &&
    (ogabasseyKora.reserved(args.reference) ||
      ogabasseyKora.reserved(args.gatewayReference))
  ) {
    try {
      await ogabasseyKora.record({
        ...args,
        orderId: args.orderId ?? '',
        amount: args.grossAmount,
        storedReference: args.gatewayReference,
      });
      return { kind: 'recorded' };
    } catch (error) {
      return { kind: 'settlement_failed', error };
    }
  }
  let gatewayFee: number;
  try {
    gatewayFee = extractVerifiedGatewayFeeNgn(
      args.gateway,
      args.gatewayResponse
    );
  } catch (error) {
    return { kind: 'settlement_failed', error };
  }
  const platformFee =
    Number(args.platformFee) ||
    calculatePlatformFee(args.grossAmount * 100).platformFee / 100;

  let orderEconomics = null;
  if (args.orderId) {
    const { data: order, error: orderEconomicsLoadError } = await args.supabase
      .from('orders')
      .select(
        'shipping_provider, shipping_funding_source, shipping_platform_retained_amount'
      )
      .eq('id', args.orderId)
      .maybeSingle();

    if (orderEconomicsLoadError) {
      return {
        kind: 'economics_load_failed',
        error: orderEconomicsLoadError,
      };
    }
    orderEconomics = order;
  }

  const settlement = resolveOrderGiglSettlementRpc(orderEconomics);
  // Same Paystack classification as the main settlement path: a verified
  // split is history only, Baci-collected money is marked spendable, and an
  // unprovable payload records nothing (fail closed).
  // The GIGL RPC caps remaining retention after earlier credits and settlements.
  let routing: SettlementRpcRouting;
  try {
    if (
      args.gateway === 'korapay' &&
      Math.round(gatewayFee * 100) + Math.round(platformFee * 100) >
        Math.round(args.grossAmount * 100)
    )
      throw new Error('Kora settlement fees exceed gross amount');
    routing =
      args.gateway === 'paystack'
        ? resolveSettlementRpcRouting({
            gatewayResponse: args.gatewayResponse,
            grossAmountKobo: Math.round(args.grossAmount * 100),
            isRedvaultDirectSettlement: false,
            settlementGateway: 'paystack',
            useGiglSettlementRpc: settlement.useGiglSettlementRpc,
          })
        : { extraMetadata: {}, extraParams: {}, rpc: settlement.settlementRpc };
  } catch (error) {
    return { kind: 'settlement_failed', error };
  }
  const { error: fallbackSettlementError } = await args.supabase.rpc(
    routing.rpc,
    {
      ...routing.extraParams,
      p_merchant_id: args.merchantId,
      p_source_type: 'order',
      p_source_id: args.orderId,
      p_gateway: args.gateway,
      p_gateway_reference: args.gatewayReference ?? args.reference,
      p_gross_amount: args.grossAmount,
      p_gateway_fee: gatewayFee,
      p_platform_fee: platformFee,
      p_description: `Order payment via ${args.gateway} (order update failed)`,
      p_metadata: {
        [`${args.gateway}_reference`]: args.reference,
        verified_gateway_fee: gatewayFee,
        order_update_failed: true,
        ...routing.extraMetadata,
        ...(settlement.hasEconomicsSnapshot
          ? {
              commerce_platform_fee: platformFee,
              retained_shipping_amount: settlement.retainedShippingAmount,
            }
          : {}),
      },
    }
  );

  if (fallbackSettlementError) {
    return { kind: 'settlement_failed', error: fallbackSettlementError };
  }

  return { kind: 'recorded' };
}

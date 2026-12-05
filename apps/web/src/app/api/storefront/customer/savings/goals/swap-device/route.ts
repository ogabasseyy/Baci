import { type NextRequest, NextResponse } from 'next/server';
import {
  getCustomerSavingsFeatureSettings,
  resolveCustomerSavingsContext,
} from '@/app/api/storefront/customer/savings/shared';
import { authenticateApiRequest } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  asSavingsDeviceQueryClient,
  readSavingsDeviceProduct,
  resolveSavingsDeviceSelection,
} from '@/lib/customer-savings-device';
import { logger } from '@/lib/logger';
import { customerSavingsGoalDeviceSwapSchema } from '@/schemas/customer-savings';
import {
  mapSavingsRpcErrorStatus,
  toSavingsRouteNumber,
  toSavingsRpcError,
} from '../route-helpers';

const swapFailureMessage = 'Failed to swap savings device';
type SwapFailureStage =
  | 'authenticate'
  | 'validate_request'
  | 'resolve_context'
  | 'read_settings'
  | 'read_device'
  | 'swap_rpc'
  | 'swap_response';

function reportSwapFailure(stage: SwapFailureStage, sqlState?: string) {
  logger.error({
    message: swapFailureMessage,
    stage,
    ...(sqlState && /^[0-9A-Z]{5}$/.test(sqlState) && { code: sqlState }),
  });
}

function readDeviceSwapRpcRow(data: unknown) {
  const row = Array.isArray(data) ? data[0] : null;
  if (typeof row !== 'object' || row === null) {
    return null;
  }

  const record = row as Record<string, unknown>;
  return typeof record.goal_id === 'string' &&
    typeof record.goal_status === 'string' &&
    typeof record.success === 'boolean'
    ? record
    : null;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  let stage: SwapFailureStage = 'authenticate';
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return NextResponse.json(
        { error: auth.error || 'Unauthorized' },
        { status: 401 }
      );
    }

    stage = 'validate_request';
    const { valid: csrfValid, response: csrfResponse } =
      await checkCsrfProtection(request);
    if (!csrfValid) {
      return (
        csrfResponse ??
        NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 })
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { code: 'MALFORMED_JSON', error: 'Malformed JSON' },
        { status: 400 }
      );
    }

    const parsed = customerSavingsGoalDeviceSwapSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid input', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    stage = 'resolve_context';
    const resolved = await resolveCustomerSavingsContext({
      identifiers: parsed.data,
      supabase: auth.supabase,
      user: auth.user,
    });
    if ('response' in resolved) {
      return resolved.response;
    }

    stage = 'read_settings';
    const featureSettings = await getCustomerSavingsFeatureSettings({
      customerId: resolved.customer.id,
      merchantId: resolved.merchant.id,
      supabase: resolved.supabase,
    });
    if (!featureSettings.savingsEnabled) {
      return NextResponse.json(
        {
          code: 'CUSTOMER_SAVINGS_DISABLED',
          error: 'Customer savings is not enabled for this merchant',
        },
        { status: 403 }
      );
    }

    stage = 'read_device';
    const product = await readSavingsDeviceProduct({
      merchantId: resolved.merchant.id,
      productId: parsed.data.productId,
      supabase: asSavingsDeviceQueryClient(resolved.supabase),
    });
    if (!product) {
      return NextResponse.json(
        {
          code: 'SAVINGS_DEVICE_PRODUCT_NOT_FOUND',
          error: 'Savings device is not available',
        },
        { status: 404 }
      );
    }

    const device = resolveSavingsDeviceSelection({
      product,
      variantId: parsed.data.variantId,
    });
    if (!device.ok) {
      return NextResponse.json(
        { code: device.code, error: device.error },
        { status: device.status }
      );
    }

    stage = 'swap_rpc';
    const { data, error } = await resolved.supabase.rpc(
      'swap_customer_savings_goal_device',
      {
        p_actor_id: auth.user.id,
        p_customer_id: resolved.customer.id,
        p_goal_id: parsed.data.goalId,
        p_merchant_id: resolved.merchant.id,
        p_product_id: product.id,
        p_product_snapshot: device.snapshot,
        p_target_amount: device.targetAmount,
        p_title: product.name,
        p_variant_id: device.variantId,
      }
    );

    if (error) {
      const rpcError = toSavingsRpcError(error);
      if (rpcError?.message === 'santa_savings_device_not_swappable') {
        return NextResponse.json(
          {
            code: 'SANTA_DEVICE_SWAP_LOCKED',
            error:
              'Your Santa Savings device stays fixed until the challenge closes.',
          },
          { status: 409 }
        );
      }
      const status = mapSavingsRpcErrorStatus(
        rpcError?.message ?? '',
        rpcError?.code
      );
      if (status === 500) {
        reportSwapFailure(stage, rpcError?.code);
        return NextResponse.json(
          { code: 'SAVINGS_DEVICE_SWAP_FAILED', error: swapFailureMessage },
          { status }
        );
      }
      return NextResponse.json(
        {
          code: rpcError?.code ?? 'SAVINGS_DEVICE_SWAP_FAILED',
          error: rpcError?.message ?? swapFailureMessage,
        },
        { status }
      );
    }

    stage = 'swap_response';
    const row = readDeviceSwapRpcRow(data);
    if (!row) {
      reportSwapFailure(stage);
      return NextResponse.json({ error: swapFailureMessage }, { status: 500 });
    }

    return NextResponse.json({
      currentAmount: toSavingsRouteNumber(row.current_amount),
      goalId: row.goal_id,
      goalStatus: row.goal_status,
      success: row.success,
      targetAmount: toSavingsRouteNumber(row.target_amount),
    });
  } catch (error) {
    reportSwapFailure(stage, toSavingsRpcError(error)?.code);
    return NextResponse.json({ error: swapFailureMessage }, { status: 500 });
  }
}

import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { hasPermission } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import { bindRetainedJumiaWebClient } from '@/lib/jumia/bind-retained-jumia-web-client';
import { JumiaClient } from '@/lib/jumia/client';
import { cancelItems, printLabels, readyToShip } from '@/lib/jumia/fulfillment';
import { JumiaApiError } from '@/lib/jumia/helpers';
import { JumiaRetainedTransportError } from '@/lib/jumia/jumia-retained-transport';
import { getOrderItems } from '@/lib/jumia/orders';
import { logger } from '@/lib/logger';
import { createClient } from '@/lib/supabase/server';
import { integrationIdSchema } from '@/schemas/marketplace';
import { createJumiaActionSubmission } from './action-submission';
import { executePackAction } from './pack-action';
import { resolveJumiaActionTargetItems } from './resolve-jumia-action-target-items';
import { updateJumiaActionOrderStatus } from './sync-jumia-action-status';

/** Derive overall action status from Jumia success/error totals */
function computeActionStatus(
  successTotal: number,
  errorTotal: number
): 'full' | 'partial' | 'failed' {
  if (successTotal === 0 && errorTotal === 0) return 'failed';
  if (errorTotal === 0) return 'full';
  if (successTotal > 0) return 'partial';
  return 'failed';
}

const ActionSchema = z.object({
  action: z.enum(['pack', 'ready_to_ship', 'print_label', 'cancel']),
  integrationId: integrationIdSchema,
  orderId: z.string().trim().min(1, 'orderId is required'),
  itemIds: z
    .array(z.string().trim().min(1, 'itemId must not be empty'))
    .optional(),
  shipmentProviderId: z.string().trim().min(1).optional(),
  trackingCode: z.string().trim().min(1).optional(),
});

export async function POST(request: NextRequest) {
  const { submitMutation, errorMessage } = createJumiaActionSubmission();
  try {
    const { valid, response } = await checkCsrfProtection(request);
    if (!valid) {
      return (
        response ??
        NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 })
      );
    }

    const cookieStore = await cookies();
    const supabase = createClient(cookieStore);

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const merchantContext = await getMerchantForApiRequest(supabase, user.id);
    if (!merchantContext) {
      return NextResponse.json(
        { error: 'Merchant not found' },
        { status: 404 }
      );
    }

    const access = toUserAccess(merchantContext);
    if (!hasPermission(access, 'integrations', 'manage')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }

    const parsed = ActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid input', details: z.flattenError(parsed.error) },
        { status: 400 }
      );
    }

    const {
      action,
      integrationId,
      orderId,
      itemIds,
      shipmentProviderId,
      trackingCode,
    } = parsed.data;
    const merchantId = merchantContext.merchantId;

    let jumiaClient: JumiaClient;
    try {
      jumiaClient = await JumiaClient.forIntegration(
        supabase,
        merchantId,
        integrationId
      );
    } catch (err: unknown) {
      if (err instanceof JumiaApiError && err.status === 404) {
        return NextResponse.json(
          { error: `Jumia integration not found: ${integrationId}` },
          { status: 404 }
        );
      }
      throw err;
    }
    // Retained quota is deliberately opt-in. When retainedWebQuotaEnabled is
    // false the binder leaves the existing authorized Web client unchanged.
    bindRetainedJumiaWebClient(jumiaClient, 'actions', request.signal);

    // Get item IDs if not provided
    // Track whether the caller targeted all items (eligible for order-level status update)
    let targetItemIds = itemIds;
    let isAllItems = false;
    if (!targetItemIds || targetItemIds.length === 0) {
      const orderItems = await getOrderItems(jumiaClient, orderId);
      if (!orderItems?.items?.length) {
        return NextResponse.json(
          { error: 'No order items found' },
          { status: 404 }
        );
      }
      targetItemIds = orderItems.items.map((i) => i.id);
      isAllItems = true;
    } else {
      // Explicit IDs can still cover the whole order: the order modal always
      // sends the full item list. Compare against the provider's complete set.
      const resolved = await resolveJumiaActionTargetItems(
        jumiaClient,
        orderId,
        targetItemIds
      );
      if (!resolved.ok) return resolved.response;
      isAllItems = resolved.isAllItems;
    }

    if (targetItemIds.length === 0) {
      return NextResponse.json(
        { error: 'No items found for this order' },
        { status: 400 }
      );
    }

    // Execute action
    switch (action) {
      case 'pack': {
        const packResult = await executePackAction({
          client: jumiaClient,
          targetItemIds,
          shipmentProviderId,
          trackingCode,
          isAllItems,
          orderId,
          merchantId,
          submitMutation,
          updateOrderStatus: (id, merchant, status) =>
            updateJumiaActionOrderStatus(supabase, id, merchant, status),
        });
        if ('error' in packResult) {
          return NextResponse.json(
            { error: packResult.error },
            { status: 400 }
          );
        }
        return NextResponse.json(packResult);
      }

      case 'ready_to_ship': {
        const rtsResult = await submitMutation(() =>
          readyToShip(jumiaClient, targetItemIds)
        );
        const rtsStatus = computeActionStatus(
          rtsResult.success?.total ?? 0,
          rtsResult.error?.total ?? 0
        );

        // Only update order-level status when ALL items were targeted (not a subset)
        const rtsSyncWarning =
          rtsStatus === 'full' && isAllItems
            ? await updateJumiaActionOrderStatus(
                supabase,
                orderId,
                merchantId,
                'ReadyToShip'
              )
            : undefined;

        return NextResponse.json({
          status: rtsStatus,
          successCount: rtsResult.success?.total ?? 0,
          errorCount: rtsResult.error?.total ?? 0,
          ...rtsSyncWarning,
        });
      }

      case 'print_label': {
        const labelResult = await submitMutation(() =>
          printLabels(jumiaClient, targetItemIds)
        );
        const successTotal = labelResult.success?.total ?? 0;
        const errorTotal = labelResult.error?.total ?? 0;
        const labels = labelResult.success?.labels ?? [];
        return NextResponse.json({
          status: computeActionStatus(successTotal, errorTotal),
          successCount: successTotal,
          errorCount: errorTotal,
          labels,
        });
      }

      case 'cancel': {
        const cancelResult = await submitMutation(() =>
          cancelItems(jumiaClient, targetItemIds)
        );
        const cancelStatus = computeActionStatus(
          cancelResult.success?.total ?? 0,
          cancelResult.error?.total ?? 0
        );

        // Only update order-level status when ALL items were targeted (not a subset)
        const cancelSyncWarning =
          cancelStatus === 'full' && isAllItems
            ? await updateJumiaActionOrderStatus(
                supabase,
                orderId,
                merchantId,
                'Cancelled'
              )
            : undefined;

        return NextResponse.json({
          status: cancelStatus,
          successCount: cancelResult.success?.total ?? 0,
          errorCount: cancelResult.error?.total ?? 0,
          ...cancelSyncWarning,
        });
      }

      default: {
        // Defense-in-depth: Zod validates the action enum above,
        // but guard against future schema/code drift.
        const _exhaustive: never = action;
        return NextResponse.json(
          { error: `Unknown action: ${_exhaustive}` },
          { status: 400 }
        );
      }
    }
  } catch (error: unknown) {
    logger.error({ message: 'Jumia Action Error', error });
    if (error instanceof JumiaRetainedTransportError) {
      return NextResponse.json(
        { error: errorMessage(error) },
        { status: error.status }
      );
    }
    // ZodError check retained as defense-in-depth for any downstream schema parsing
    const rawStatus =
      error instanceof z.ZodError
        ? 400
        : (error as { status?: number })?.status;
    const status =
      typeof rawStatus === 'number' &&
      Number.isInteger(rawStatus) &&
      rawStatus >= 400 &&
      rawStatus <= 599
        ? rawStatus
        : 500;
    return NextResponse.json(
      {
        error:
          error instanceof z.ZodError ? 'Validation failed' : 'Action failed',
        details: error instanceof z.ZodError ? error.issues : undefined,
      },
      { status }
    );
  }
}

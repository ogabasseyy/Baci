import { payOnDeliveryManagement } from '@baci/shared/contracts';
import { type NextRequest, NextResponse } from 'next/server';
import { resolveFeatureSettingsAccess } from '@/app/api/merchant/features/resolve-feature-settings-access';
import { authenticateApiRequest } from '@/lib/api-auth';
import {
  revalidateFeatures,
  revalidateMerchant,
} from '@/lib/cache-revalidation';
import { checkCsrfProtection } from '@/lib/csrf';
import { logger } from '@/lib/logger';
import { loadMerchantPayOnDeliveryState } from '@/lib/pay-on-delivery/load-merchant-pod-state';
import { mapPayOnDeliveryManagementRpcError } from '@/lib/pay-on-delivery/pay-on-delivery-errors';

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return jsonNoStore({ error: auth.error || 'Unauthorized' }, 401);
    }

    const requestedMerchantId = request.nextUrl.searchParams.get('merchantId');
    const { access, error: accessError } = await resolveFeatureSettingsAccess({
      permission: 'read',
      requestedMerchantId,
      supabase: auth.supabase,
      userId: auth.user.id,
    });
    if (accessError || !access) {
      return jsonNoStore(
        { error: accessError?.message ?? 'Forbidden' },
        accessError?.status ?? 403
      );
    }

    const state = await loadMerchantPayOnDeliveryState(
      auth.supabase,
      access.merchantId
    );
    return jsonNoStore(state);
  } catch (error) {
    logger.error({
      message: 'GET /api/merchant/pay-on-delivery/settings failed',
      error: error instanceof Error ? error : new Error('Unknown error'),
    });
    return jsonNoStore(
      { error: 'Unable to load Pay on Delivery settings.' },
      500
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return jsonNoStore({ error: auth.error || 'Unauthorized' }, 401);
    }

    const csrf = await checkCsrfProtection(request);
    if (!csrf.valid) {
      return jsonNoStore({ error: 'CSRF validation failed' }, 403);
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return jsonNoStore({ error: 'Invalid JSON body' }, 400);
    }

    const parsed =
      payOnDeliveryManagement.settingsPatchSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonNoStore(
        {
          error:
            parsed.error.issues[0]?.message ??
            'Invalid Pay on Delivery settings payload.',
          code: 'POD_SETTINGS_INVALID',
        },
        400
      );
    }

    const { access, error: accessError } = await resolveFeatureSettingsAccess({
      permission: 'edit',
      requestedMerchantId: parsed.data.merchantId ?? null,
      supabase: auth.supabase,
      userId: auth.user.id,
    });
    if (accessError || !access) {
      return jsonNoStore(
        { error: accessError?.message ?? 'Forbidden' },
        accessError?.status ?? 403
      );
    }

    const { error: rpcError } = await auth.supabase.rpc(
      'update_pay_on_delivery_settings_v1',
      {
        p_merchant_id: access.merchantId,
        p_expected_settings_version: parsed.data.expectedSettingsVersion,
        p_enabled: parsed.data.enabled,
        p_minimum_product_subtotal:
          parsed.data.minimumProductSubtotal !== null
            ? Number(parsed.data.minimumProductSubtotal)
            : null,
        p_maximum_product_subtotal:
          parsed.data.maximumProductSubtotal !== null
            ? Number(parsed.data.maximumProductSubtotal)
            : null,
        p_currency: parsed.data.currency ?? null,
        p_location_mode: parsed.data.locationMode ?? null,
        p_locations: parsed.data.locations ?? null,
      }
    );

    if (rpcError) {
      const mapped = mapPayOnDeliveryManagementRpcError(rpcError);
      if (mapped.status === 409) {
        const freshState = await loadMerchantPayOnDeliveryState(
          auth.supabase,
          access.merchantId
        );
        return jsonNoStore(
          { error: mapped.error, code: mapped.code, state: freshState },
          409
        );
      }
      return jsonNoStore(
        { error: mapped.error, code: mapped.code },
        mapped.status
      );
    }

    revalidateFeatures(access.merchantId);
    revalidateMerchant(access.merchantId);

    const state = await loadMerchantPayOnDeliveryState(
      auth.supabase,
      access.merchantId
    );
    return jsonNoStore(state);
  } catch (error) {
    logger.error({
      message: 'PATCH /api/merchant/pay-on-delivery/settings failed',
      error: error instanceof Error ? error : new Error('Unknown error'),
    });
    return jsonNoStore(
      { error: 'Unable to update Pay on Delivery settings.' },
      500
    );
  }
}

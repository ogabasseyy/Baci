import { randomUUID } from 'node:crypto';
import { normalizeRegisteredAddress, SOCIAL_MEDIA_KEYS } from '@baci/shared';
import { type NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest, hasPermission } from '@/lib/api-auth';
import { AUTHORITY_PROFILE_KEYS } from '@/lib/authority-profile-url';
import { revalidateMerchant } from '@/lib/cache-revalidation';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import {
  formatMerchantSettingsErrors,
  merchantSettingsRequestSchema,
} from '@/schemas/merchant-settings';

const ALL_SOCIAL_MEDIA_KEYS = [
  ...SOCIAL_MEDIA_KEYS,
  ...AUTHORITY_PROFILE_KEYS,
] as const;

function isFullBlankSocialMediaPayload(
  socialMedia: Record<string, string | null | undefined>
): boolean {
  return (
    ALL_SOCIAL_MEDIA_KEYS.every((key) => Object.hasOwn(socialMedia, key)) &&
    Object.values(socialMedia).every(
      (value) => (value ?? '').trim().length === 0
    )
  );
}

function merchantSettingsAuthError(message: string) {
  if (message.includes('merchant_settings_mfa_required')) {
    return NextResponse.json(
      {
        code: 'MFA_REQUIRED',
        error: 'Verify your second factor before changing merchant settings.',
      },
      { status: 403 }
    );
  }

  if (message.includes('merchant_settings_reauthentication_required')) {
    return NextResponse.json(
      {
        code: 'REAUTHENTICATION_REQUIRED',
        error: 'Sign in again before changing merchant settings.',
      },
      { status: 403 }
    );
  }

  return null;
}

function merchantSettingsUpdateFailureResponse() {
  return NextResponse.json(
    {
      code: 'MERCHANT_SETTINGS_UPDATE_FAILED',
      error: 'Failed to update merchant settings',
    },
    { status: 500 }
  );
}

export async function PATCH(request: NextRequest) {
  const auth = await authenticateApiRequest(request);
  if (auth.error || !auth.user || !auth.supabase) {
    return NextResponse.json(
      { error: auth.error || 'Unauthorized' },
      { status: 401 }
    );
  }

  const { valid, response } = await checkCsrfProtection(request);
  if (!valid) {
    return (
      response ??
      NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 })
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch (error) {
    console.error('Invalid merchant settings payload:', error);
    return NextResponse.json(
      { error: 'Invalid request body' },
      { status: 400 }
    );
  }

  const parseResult = merchantSettingsRequestSchema.safeParse(rawBody);

  if (!parseResult.success) {
    return NextResponse.json(
      {
        error: 'Validation failed',
        details: formatMerchantSettingsErrors(parseResult.error),
      },
      { status: 400 }
    );
  }

  const body = parseResult.data;
  const social =
    body.social_media !== undefined || body.clear_social_media === true;
  const requestId = randomUUID();
  const reported = request.headers.get('x-baci-social-client') ?? '';
  const client = /^(web|(android|ios|mobile):([0-9]{1,10}|unknown))$/.test(
    reported
  )
    ? reported
    : 'unknown';
  let merchantId: string | undefined;
  let actorScope = 'unresolved';
  const incomingSocialMedia = body.social_media ?? {};
  const shouldClearSocialMedia =
    body.clear_social_media === true ||
    (body.social_media !== undefined &&
      isFullBlankSocialMediaPayload(incomingSocialMedia));
  function withRequestId(response: NextResponse) {
    if (social) response.headers.set('x-baci-social-request', requestId);
    return response;
  }
  function trace(outcome: string) {
    if (!social) return;
    console.info('merchant.social.save', {
      requestId,
      actorId: auth.user?.id,
      merchantId,
      actorScope,
      client,
      fields: ALL_SOCIAL_MEDIA_KEYS.filter((key) =>
        Object.hasOwn(incomingSocialMedia, key)
      ),
      operation: shouldClearSocialMedia ? 'clear' : 'merge',
      outcome,
    });
  }
  try {
    const merchantContext = await getMerchantForApiRequest(
      auth.supabase,
      auth.user.id,
      { requestedMerchantId: body.merchantId }
    );
    if (!merchantContext) {
      trace('merchant_unresolved');
      return NextResponse.json(
        { error: 'Merchant not found' },
        { status: 404 }
      );
    }

    const access = toUserAccess(merchantContext);
    merchantId = merchantContext.merchantId;
    actorScope = access.isOwner ? 'owner' : 'staff';
    if (!hasPermission(access, 'settings', 'edit')) {
      trace('forbidden');
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const settingsPatch: Record<string, unknown> = {};
    if (body.vat_registration_status !== undefined) {
      settingsPatch.vat_registration_status = body.vat_registration_status;
    }

    if (body.tax_identification_number !== undefined) {
      settingsPatch.tax_identification_number =
        body.tax_identification_number || null;
    }

    if (body.legal_entity_name !== undefined) {
      settingsPatch.legal_entity_name = body.legal_entity_name || null;
    }

    if (body.registered_address !== undefined) {
      settingsPatch.registered_address = normalizeRegisteredAddress(
        body.registered_address
      );
    }

    if (body.state_code !== undefined) {
      settingsPatch.state_code = body.state_code || null;
    }

    if (!social && Object.keys(settingsPatch).length === 0) {
      return NextResponse.json(
        {
          error: 'Validation failed',
          details: { _root: ['No changes provided'] },
        },
        { status: 400 }
      );
    }

    const mutation = auth.supabase.rpc('update_merchant_social_media', {
      p_clear: shouldClearSocialMedia,
      p_merchant_id: merchantContext.merchantId,
      p_settings: settingsPatch,
      p_social_media: incomingSocialMedia,
    });

    if (social) {
      mutation.setHeader('x-baci-social-request', requestId);
      mutation.setHeader('x-baci-social-client', client);
      trace('started');
    }
    const { data: merchant, error } = await mutation;
    if (error || !merchant) {
      trace(
        error?.message?.includes('merchant_settings_reauthentication_required')
          ? 'reauth_required'
          : error?.message?.includes('merchant_settings_mfa_required')
            ? 'mfa_required'
            : 'rpc_error'
      );
      const authErrorResponse = merchantSettingsAuthError(error?.message ?? '');
      if (authErrorResponse) return withRequestId(authErrorResponse);

      if (!social) console.error('Merchant settings update failed:', error);
      return withRequestId(merchantSettingsUpdateFailureResponse());
    }

    if (social) {
      const saved = merchant.social_media;
      const patch = Object.entries(incomingSocialMedia);
      const matches =
        merchant.id === merchantId &&
        saved != null &&
        typeof saved === 'object' &&
        !Array.isArray(saved) &&
        (!shouldClearSocialMedia ||
          Object.keys(saved).length ===
            patch.filter(([, value]) => value?.trim()).length) &&
        patch.every(
          ([key, value]) => (saved[key] ?? '') === (value ?? '').trim()
        );
      trace(matches ? 'receipt_matched' : 'receipt_mismatch');
    }
    try {
      revalidateMerchant(
        merchantContext.merchantId,
        typeof merchant.slug === 'string' ? merchant.slug : undefined
      );
    } catch (revalidationError) {
      console.warn('Merchant settings cache revalidation failed:', {
        error: revalidationError,
        merchantId: merchantContext.merchantId,
      });
    }

    return withRequestId(NextResponse.json({ merchant }));
  } catch (error) {
    trace('exception');
    if (!social) console.error('Merchant settings update failed:', error);
    return withRequestId(merchantSettingsUpdateFailureResponse());
  }
}

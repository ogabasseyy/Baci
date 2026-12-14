import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveMyCoverDeviceImage } from '@/lib/insurance/upload-device-photo';
import { logger } from '@/lib/logger';
import {
  createMyCoverClient,
  MyCoverError,
  type MyCoverInitiateResponse,
  type MyCoverPolicy,
  normalizeMyCoverDeviceColor,
} from '@/lib/mycover';
import { formatPhoneForMyCover } from '@/lib/phone';
import type { ActivateInsuranceInput } from '@/schemas/insurance-activation';
import {
  type ActivateInsuranceResult,
  type ClaimRpcResult,
  InsuranceActivationError,
  prepareInsuranceActivation,
  splitCustomerName,
} from './insurance-activation-prep';
import {
  assertActivationServerProofReady,
  finalizeCompletedActivation,
  finalizeCustomerActivationWithProof,
  pollRequestOnceOrTwice,
  resolveExistingActivationClaim,
} from './insurance-activation-provider';
import { isExplicitMyCoverRejection } from './insurance-purchase-persistence';

export { type ActivateInsuranceResult, InsuranceActivationError };

function extractInitiatedPolicy(
  initiated: MyCoverInitiateResponse & Partial<MyCoverPolicy>
): MyCoverPolicy | null {
  if (initiated.policy) {
    return initiated.policy;
  }
  if (
    typeof initiated.id === 'string' &&
    initiated.id.trim().length > 0 &&
    typeof initiated.policy_number === 'string' &&
    initiated.policy_number.trim().length > 0
  ) {
    return initiated as unknown as MyCoverPolicy;
  }
  return null;
}

/**
 * Customer-initiated Option B Ogabassey Assurance activation after delivery.
 * Strictly operates under the authenticated caller's RLS-scoped Supabase client.
 */
export async function activateOrderInsuranceForCustomer(options: {
  supabase: SupabaseClient;
  input: ActivateInsuranceInput;
  uploadedPhoto?: { blob: Blob; filename: string } | null;
  pollIntervalsMs?: number[];
}): Promise<ActivateInsuranceResult> {
  const { supabase, input, uploadedPhoto, pollIntervalsMs } = options;

  const myCover = createMyCoverClient();
  if (!myCover) {
    throw new InsuranceActivationError(
      'Insurance provider is temporarily unavailable. Please try again shortly.',
      503,
      'PROVIDER_UNAVAILABLE'
    );
  }

  const ctx = await prepareInsuranceActivation(
    supabase,
    input,
    normalizeMyCoverDeviceColor
  );
  if (!uploadedPhoto) {
    throw new InsuranceActivationError(
      'Please upload a clear photo of your device to activate protection.',
      400,
      'PHOTO_REQUIRED'
    );
  }

  const { order, item } = ctx;
  const deterministicRef = `baci-act-${order.id}-${item.id}`;

  await assertActivationServerProofReady(supabase, deterministicRef);

  const { data: claimData, error: claimError } = await supabase.rpc(
    'claim_customer_insurance_activation',
    {
      p_order_id: order.id,
      p_order_item_id: item.id,
      p_reference_id: deterministicRef,
      p_mycover_product_id: ctx.productId,
      p_provider_name: ctx.providerName,
      p_items_insured: ctx.itemsInsured,
    }
  );

  if (claimError || !claimData) {
    logger.error({
      message: 'Failed to claim customer insurance activation slot',
      error: claimError,
      orderId: order.id,
      orderItemId: item.id,
    });
    throw new InsuranceActivationError(
      'Unable to start activation right now. Please try again.',
      500,
      'CLAIM_FAILED'
    );
  }

  const claim = claimData as unknown as ClaimRpcResult;

  if (claim.already_exists) {
    return resolveExistingActivationClaim(
      supabase,
      myCover,
      claim,
      pollIntervalsMs
    );
  }

  const referenceId = claim.mycover_reference_id || deterministicRef;
  let initiatedRequestId: string | null = null;
  let initiatedProviderReferenceId: string | undefined;
  let initiationAttempted = false;

  try {
    const imageUploadId = await resolveMyCoverDeviceImage({
      myCover,
      uploadedFile: uploadedPhoto.blob,
      uploadedFilename: uploadedPhoto.filename,
    });

    const { firstName, lastName } = splitCustomerName(order.customer_name);
    const purchaseDate = (
      order.delivered_at ||
      order.created_at ||
      new Date().toISOString()
    ).slice(0, 10);

    initiationAttempted = true;
    const initiated = await myCover.initiateGadgetPurchase(
      {
        product_id: ctx.productId,
        first_name: firstName,
        last_name: lastName,
        email: order.customer_email || '',
        phone_number: formatPhoneForMyCover(order.customer_phone || ''),
        address: order.shipping_address?.address || 'Lagos, Nigeria',
        gender: input.gender,
        date_of_birth: input.dateOfBirth,
        device_type: ctx.resolvedDeviceType,
        device_make: ctx.resolvedMake,
        device_model: ctx.resolvedModel,
        device_color: ctx.resolvedColor,
        serial_number: ctx.resolvedSerial ?? '',
        ...(ctx.resolvedDeviceType !== 'Laptop' && ctx.resolvedImei
          ? { imei: ctx.resolvedImei }
          : {}),
        bought_for_self: true,
        reference_id: referenceId,
        device_purchase_date: purchaseDate,
        image_url: imageUploadId,
        value: ctx.insuredValue,
      },
      referenceId
    );

    initiatedProviderReferenceId = initiated.reference_id?.trim() || undefined;
    const immediatePolicy = extractInitiatedPolicy(initiated);
    if (immediatePolicy) {
      return finalizeCompletedActivation(
        supabase,
        claim.policy_id,
        referenceId,
        immediatePolicy,
        initiated.request_id ?? undefined,
        false,
        initiatedProviderReferenceId
      );
    }

    initiatedRequestId = initiated.request_id || initiated.reference_id || null;

    if (initiated.status === 'failed' || !initiatedRequestId) {
      const reason =
        'Ogabassey Assurance could not activate protection for this device.';
      await finalizeCustomerActivationWithProof(supabase, {
        policyId: claim.policy_id,
        status: 'failed',
        referenceId,
        mycoverRequestId: initiatedRequestId ?? undefined,
        mycoverProviderReferenceId: initiatedProviderReferenceId,
        failureReason: reason,
      });
      throw new InsuranceActivationError(reason, 400, 'PROVIDER_REJECTED');
    }

    await finalizeCustomerActivationWithProof(supabase, {
      policyId: claim.policy_id,
      status: 'processing',
      referenceId,
      mycoverRequestId: initiatedRequestId,
      mycoverProviderReferenceId: initiatedProviderReferenceId,
    });

    const pollResult = await pollRequestOnceOrTwice(
      myCover,
      initiatedRequestId,
      pollIntervalsMs
    );

    if (pollResult.state === 'completed') {
      return finalizeCompletedActivation(
        supabase,
        claim.policy_id,
        referenceId,
        pollResult.policy,
        initiatedRequestId,
        false,
        initiatedProviderReferenceId
      );
    }

    if (pollResult.state === 'failed') {
      await finalizeCustomerActivationWithProof(supabase, {
        policyId: claim.policy_id,
        status: 'failed',
        referenceId,
        mycoverRequestId: initiatedRequestId,
        mycoverProviderReferenceId: initiatedProviderReferenceId,
        failureReason: pollResult.reason,
      });
      throw new InsuranceActivationError(
        pollResult.reason,
        400,
        'PROVIDER_REJECTED'
      );
    }

    return {
      policyId: claim.policy_id,
      status: 'processing',
      policyNumber: null,
      inspectionLink: null,
      claimLink: null,
      alreadyExisted: false,
    };
  } catch (error) {
    if (error instanceof InsuranceActivationError) {
      throw error;
    }

    const message =
      error instanceof Error ? error.message : 'Activation request failed';
    // Once initiation returned a request/reference ID, 4xx during status polling (e.g. 429) must preserve processing.
    const isExplicitRejection =
      !initiationAttempted ||
      (!initiatedRequestId && isExplicitMyCoverRejection(error));

    if (isExplicitRejection) {
      await finalizeCustomerActivationWithProof(supabase, {
        policyId: claim.policy_id,
        status: 'failed',
        referenceId,
        mycoverRequestId: initiatedRequestId ?? undefined,
        mycoverProviderReferenceId: initiatedProviderReferenceId,
        failureReason: message,
        swallowError: true,
      });
      throw new InsuranceActivationError(
        message,
        error instanceof MyCoverError && error.status >= 400 ? 400 : 502,
        'ACTIVATION_FAILED'
      );
    }

    logger.warn({
      message: 'MyCover activation ambiguous after initiate; keeping reference',
      error,
      policyId: claim.policy_id,
      requestId: initiatedRequestId,
    });

    return {
      policyId: claim.policy_id,
      status: 'processing',
      policyNumber: null,
      inspectionLink: null,
      claimLink: null,
      alreadyExisted: false,
    };
  }
}

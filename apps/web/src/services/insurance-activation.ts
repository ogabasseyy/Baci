import {
  getAssuranceMinOrderValue,
  inferDeviceMakeFromItem,
  inferDeviceTypeFromItem,
  isLaptopAssuranceItem,
  normalizeReceiptFulfillmentDetails,
  resolveAssuranceMyCoverProductId,
  resolveReceiptItemFulfillmentDetails,
} from '@baci/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getMyCoverGadgetProductId, getMyCoverLaptopProductId } from '@/env';
import { resolveMyCoverDeviceImage } from '@/lib/insurance/upload-device-photo';
import { logger } from '@/lib/logger';
import {
  createMyCoverClient,
  MYCOVER_PRODUCTS,
  MyCoverError,
  type MyCoverPolicy,
  normalizeMyCoverDeviceColor,
} from '@/lib/mycover';
import { formatPhoneForMyCover } from '@/lib/phone';
import type { ActivateInsuranceInput } from '@/schemas/insurance-activation';

export class InsuranceActivationError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 400, code = 'ACTIVATION_ERROR') {
    super(message);
    this.name = 'InsuranceActivationError';
    this.status = status;
    this.code = code;
  }
}

export interface ActivateInsuranceResult {
  policyId: string;
  status: 'active' | 'processing' | 'failed';
  policyNumber: string | null;
  inspectionLink: string | null;
  claimLink: string | null;
  failureReason?: string | null;
  alreadyExisted: boolean;
}

interface OrderRow {
  id: string;
  merchant_id: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  shipping_address: { address?: string } | null;
  fulfillment_details: unknown;
  payment_status: string | null;
  shipping_status: string | null;
  delivered_at: string | null;
  created_at: string | null;
  order_items: Array<{
    id: string;
    product_id: string | null;
    name: string;
    variant_name: string | null;
    has_assurance: boolean | null;
    assurance_fee: number | null;
    price: number;
    quantity: number;
    image_url: string | null;
    fulfillment_data: Record<string, unknown> | null;
  }>;
}

interface ClaimRpcResult {
  already_exists: boolean;
  policy_id: string;
  status: string;
  mycover_reference_id: string | null;
  mycover_request_id: string | null;
  inspection_link: string | null;
  claim_link: string | null;
}

const ELIGIBLE_DELIVERY_STATUSES = new Set(['delivered', 'completed']);

function extractFirstProductImage(images: unknown): string | null {
  if (!Array.isArray(images)) {
    return null;
  }
  for (const entry of images) {
    if (typeof entry === 'string' && entry.trim()) {
      return entry.trim();
    }
    if (
      entry &&
      typeof entry === 'object' &&
      'url' in entry &&
      typeof (entry as { url: unknown }).url === 'string'
    ) {
      return (entry as { url: string }).url.trim();
    }
  }
  return null;
}

function readItemIdentifier(
  fulfillmentData: Record<string, unknown> | null | undefined,
  keys: string[]
): string | null {
  if (!fulfillmentData) {
    return null;
  }
  for (const key of keys) {
    const val = fulfillmentData[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return null;
}

function splitCustomerName(fullName: string | null): {
  firstName: string;
  lastName: string;
} {
  const safe = fullName?.trim() || 'Customer';
  const [firstName = 'Customer', ...rest] = safe.split(/\s+/);
  return {
    firstName,
    lastName: rest.join(' ') || firstName,
  };
}

async function fetchPolicyLinks(
  supabase: SupabaseClient,
  policyId: string
): Promise<{
  mycover_policy_number: string | null;
  inspection_link: string | null;
  claim_link: string | null;
  activation_failure_reason: string | null;
} | null> {
  const { data } = await supabase
    .from('order_insurance_policies')
    .select(
      'mycover_policy_number, inspection_link, claim_link, activation_failure_reason'
    )
    .eq('id', policyId)
    .maybeSingle();
  return data;
}

async function pollRequestOnceOrTwice(
  myCover: NonNullable<ReturnType<typeof createMyCoverClient>>,
  requestId: string,
  pollIntervalsMs = [0, 1000, 1500]
): Promise<
  | { state: 'completed'; policy: MyCoverPolicy }
  | { state: 'failed'; reason: string }
  | { state: 'processing' }
> {
  for (let i = 0; i < pollIntervalsMs.length; i++) {
    const delay = pollIntervalsMs[i] ?? 0;
    if (delay > 0) {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    const statusRes = await myCover.getRequestStatus(requestId);
    const policy = statusRes.policy ?? statusRes.data?.policy;
    if (statusRes.status === 'completed' && policy) {
      return { state: 'completed', policy };
    }
    if (statusRes.status === 'failed') {
      return {
        state: 'failed',
        reason:
          statusRes.failure_reason || 'Ogabassey Assurance activation failed.',
      };
    }
  }
  return { state: 'processing' };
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

  const { data: orderData, error: orderError } = await supabase
    .from('orders')
    .select(`
      id, merchant_id, customer_id, customer_name, customer_email, customer_phone,
      shipping_address, fulfillment_details, payment_status, shipping_status,
      delivered_at, created_at,
      order_items (
        id, product_id, name, variant_name, has_assurance, assurance_fee,
        price, quantity, image_url, fulfillment_data
      )
    `)
    .eq('id', input.orderId)
    .maybeSingle();

  if (orderError || !orderData) {
    throw new InsuranceActivationError(
      'Order not found or access denied.',
      404,
      'ORDER_NOT_FOUND'
    );
  }

  const order = orderData as unknown as OrderRow;
  if ((order.payment_status || '').toLowerCase() !== 'paid') {
    throw new InsuranceActivationError(
      'Order payment must be completed before activating protection.',
      400,
      'ORDER_NOT_PAID'
    );
  }

  if (
    !ELIGIBLE_DELIVERY_STATUSES.has((order.shipping_status || '').toLowerCase())
  ) {
    throw new InsuranceActivationError(
      'Ogabassey Assurance can be activated once your order has been delivered.',
      400,
      'ORDER_NOT_DELIVERED'
    );
  }

  const item = order.order_items.find((row) => row.id === input.orderItemId);
  if (item?.has_assurance !== true) {
    throw new InsuranceActivationError(
      'Selected item does not include Ogabassey Assurance.',
      400,
      'ASSURED_ITEM_NOT_FOUND'
    );
  }

  const { data: product } = item.product_id
    ? await supabase
        .from('products')
        .select('id, name, brand, category, color, images')
        .eq('id', item.product_id)
        .maybeSingle()
    : { data: null };

  const itemMeta = {
    name: item.name,
    category: product?.category ?? null,
    price: item.price,
  };
  const insuredValue = Number(item.price);
  const minValue = getAssuranceMinOrderValue(itemMeta);
  if (!Number.isFinite(insuredValue) || insuredValue < minValue) {
    throw new InsuranceActivationError(
      `Item value must be at least NGN ${minValue.toLocaleString('en-NG')} for Ogabassey Assurance.`,
      400,
      'MIN_VALUE_NOT_MET'
    );
  }

  const isLaptop =
    input.deviceType === 'Laptop' || isLaptopAssuranceItem(itemMeta);
  const productId = resolveAssuranceMyCoverProductId({
    isLaptop,
    insuredValue,
    gadgetProductId: getMyCoverGadgetProductId(),
    laptopProductId: getMyCoverLaptopProductId(),
  });
  const providerName =
    MYCOVER_PRODUCTS[productId]?.providerName ||
    'Sovereign Trust Insurance Plc';

  const normalizedOrderFulfillment = normalizeReceiptFulfillmentDetails(
    order.fulfillment_details
  );
  const orderItemFulfillment = normalizedOrderFulfillment
    ? resolveReceiptItemFulfillmentDetails(normalizedOrderFulfillment, item)
    : null;

  const resolvedImei =
    input.imei?.trim() ||
    readItemIdentifier(item.fulfillment_data, ['imei', 'imei_number']) ||
    orderItemFulfillment?.imei ||
    normalizedOrderFulfillment?.imei ||
    undefined;

  const resolvedSerial =
    input.serialNumber?.trim() ||
    readItemIdentifier(item.fulfillment_data, [
      'serialNumber',
      'serial_number',
    ]) ||
    orderItemFulfillment?.serialNumber ||
    normalizedOrderFulfillment?.serialNumber ||
    (!isLaptop ? resolvedImei : undefined);

  if (isLaptop && (!resolvedSerial || resolvedSerial.length < 10)) {
    throw new InsuranceActivationError(
      'Laptop protection requires a serial number with at least 10 characters.',
      400,
      'SERIAL_REQUIRED'
    );
  }

  if (!isLaptop && !resolvedSerial && !resolvedImei) {
    throw new InsuranceActivationError(
      'Please enter your device IMEI or serial number.',
      400,
      'IDENTIFIER_REQUIRED'
    );
  }

  const resolvedDeviceType =
    input.deviceType ??
    (inferDeviceTypeFromItem(itemMeta) === 'Laptop'
      ? 'Laptop'
      : inferDeviceTypeFromItem(itemMeta) === 'Phone'
        ? 'Phone'
        : 'Others');
  const resolvedMake =
    input.deviceMake?.trim() ||
    product?.brand?.trim() ||
    inferDeviceMakeFromItem({ brand: product?.brand, name: item.name });
  const resolvedModel = input.deviceModel?.trim() || item.name;
  const resolvedColor = normalizeMyCoverDeviceColor(
    input.deviceColor?.trim() || product?.color
  );

  const myCover = createMyCoverClient();
  if (!myCover) {
    throw new InsuranceActivationError(
      'Insurance provider is temporarily unavailable. Please try again shortly.',
      503,
      'PROVIDER_UNAVAILABLE'
    );
  }

  const referenceId = `baci-act-${order.id}-${item.id}`;
  const itemsInsured = {
    item_id: item.id,
    product_id: item.product_id,
    product_name: item.name,
    serial_number: resolvedSerial ?? null,
    imei: !isLaptop ? (resolvedImei ?? null) : null,
    device_type: resolvedDeviceType,
    device_make: resolvedMake,
    device_model: resolvedModel,
    device_color: resolvedColor,
  };

  const { data: claimData, error: claimError } = await supabase.rpc(
    'claim_customer_insurance_activation',
    {
      p_order_id: order.id,
      p_order_item_id: item.id,
      p_reference_id: referenceId,
      p_mycover_product_id: productId,
      p_provider_name: providerName,
      p_items_insured: itemsInsured,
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
    if (claim.status === 'processing' && claim.mycover_request_id) {
      try {
        const pollResult = await pollRequestOnceOrTwice(
          myCover,
          claim.mycover_request_id,
          pollIntervalsMs ?? [0]
        );
        if (pollResult.state === 'completed') {
          await supabase.rpc('finalize_customer_insurance_activation', {
            p_policy_id: claim.policy_id,
            p_status: 'active',
            p_mycover_policy_id: pollResult.policy.id,
            p_mycover_policy_number: pollResult.policy.policy_number,
            p_mycover_purchase_id: pollResult.policy.purchase_id,
            p_mycover_customer_id: pollResult.policy.customer_id,
            p_premium_amount:
              Number.parseFloat(pollResult.policy.amount) || undefined,
            p_policy_start_date: pollResult.policy.start_date,
            p_policy_expiry_date: pollResult.policy.expiration_date,
            p_certificate_url: pollResult.policy.certificate_url ?? undefined,
          });
          const links = await fetchPolicyLinks(supabase, claim.policy_id);
          return {
            policyId: claim.policy_id,
            status: 'active',
            policyNumber:
              links?.mycover_policy_number ?? pollResult.policy.policy_number,
            inspectionLink: links?.inspection_link ?? null,
            claimLink: links?.claim_link ?? null,
            alreadyExisted: true,
          };
        }
        if (pollResult.state === 'failed') {
          await supabase.rpc('finalize_customer_insurance_activation', {
            p_policy_id: claim.policy_id,
            p_status: 'failed',
            p_failure_reason: pollResult.reason,
          });
          return {
            policyId: claim.policy_id,
            status: 'failed',
            policyNumber: null,
            inspectionLink: null,
            claimLink: null,
            failureReason: pollResult.reason,
            alreadyExisted: true,
          };
        }
      } catch (err) {
        logger.warn({
          message: 'Polling existing processing policy activation failed',
          error: err,
          policyId: claim.policy_id,
        });
      }
    }

    const existingLinks = await fetchPolicyLinks(supabase, claim.policy_id);
    return {
      policyId: claim.policy_id,
      status:
        claim.status === 'active'
          ? 'active'
          : claim.status === 'failed'
            ? 'failed'
            : 'processing',
      policyNumber: existingLinks?.mycover_policy_number ?? null,
      inspectionLink:
        existingLinks?.inspection_link ?? claim.inspection_link ?? null,
      claimLink: existingLinks?.claim_link ?? claim.claim_link ?? null,
      failureReason: existingLinks?.activation_failure_reason ?? null,
      alreadyExisted: true,
    };
  }

  let initiatedRequestId: string | null = null;

  try {
    const fallbackImageUrl =
      item.image_url?.trim() || extractFirstProductImage(product?.images);

    const imageUploadId = await resolveMyCoverDeviceImage({
      myCover,
      uploadedFile: uploadedPhoto?.blob ?? null,
      uploadedFilename: uploadedPhoto?.filename,
      imageUrlOrUploadId: fallbackImageUrl,
    });

    const { firstName, lastName } = splitCustomerName(order.customer_name);
    const purchaseDate = (
      order.delivered_at ||
      order.created_at ||
      new Date().toISOString()
    ).slice(0, 10);

    const initiated = await myCover.initiateGadgetPurchase(
      {
        product_id: productId,
        first_name: firstName,
        last_name: lastName,
        email: order.customer_email || '',
        phone_number: formatPhoneForMyCover(order.customer_phone || ''),
        address: order.shipping_address?.address || 'Lagos, Nigeria',
        gender: input.gender,
        date_of_birth: input.dateOfBirth,
        device_type: resolvedDeviceType,
        device_make: resolvedMake,
        device_model: resolvedModel,
        device_color: resolvedColor,
        serial_number: resolvedSerial ?? '',
        ...(resolvedDeviceType !== 'Laptop' && resolvedImei
          ? { imei: resolvedImei }
          : {}),
        bought_for_self: true,
        reference_id: referenceId,
        device_purchase_date: purchaseDate,
        image_url: imageUploadId,
        value: insuredValue,
      },
      referenceId
    );

    if (initiated.policy) {
      const policy = initiated.policy;
      await supabase.rpc('finalize_customer_insurance_activation', {
        p_policy_id: claim.policy_id,
        p_status: 'active',
        p_mycover_request_id: initiated.request_id ?? undefined,
        p_mycover_policy_id: policy.id,
        p_mycover_policy_number: policy.policy_number,
        p_mycover_purchase_id: policy.purchase_id,
        p_mycover_customer_id: policy.customer_id,
        p_premium_amount: Number.parseFloat(policy.amount) || undefined,
        p_policy_start_date: policy.start_date,
        p_policy_expiry_date: policy.expiration_date,
        p_certificate_url: policy.certificate_url ?? undefined,
      });

      const links = await fetchPolicyLinks(supabase, claim.policy_id);
      return {
        policyId: claim.policy_id,
        status: 'active',
        policyNumber: links?.mycover_policy_number ?? policy.policy_number,
        inspectionLink: links?.inspection_link ?? null,
        claimLink: links?.claim_link ?? null,
        alreadyExisted: false,
      };
    }

    initiatedRequestId = initiated.request_id || initiated.reference_id || null;

    if (initiated.status === 'failed' || !initiatedRequestId) {
      const reason =
        'Ogabassey Assurance could not activate protection for this device.';
      await supabase.rpc('finalize_customer_insurance_activation', {
        p_policy_id: claim.policy_id,
        p_status: 'failed',
        p_mycover_request_id: initiatedRequestId ?? undefined,
        p_failure_reason: reason,
      });
      throw new InsuranceActivationError(reason, 400, 'PROVIDER_REJECTED');
    }

    await supabase.rpc('finalize_customer_insurance_activation', {
      p_policy_id: claim.policy_id,
      p_status: 'processing',
      p_mycover_request_id: initiatedRequestId,
    });

    const pollResult = await pollRequestOnceOrTwice(
      myCover,
      initiatedRequestId,
      pollIntervalsMs
    );

    if (pollResult.state === 'completed') {
      const policy = pollResult.policy;
      await supabase.rpc('finalize_customer_insurance_activation', {
        p_policy_id: claim.policy_id,
        p_status: 'active',
        p_mycover_request_id: initiatedRequestId,
        p_mycover_policy_id: policy.id,
        p_mycover_policy_number: policy.policy_number,
        p_mycover_purchase_id: policy.purchase_id,
        p_mycover_customer_id: policy.customer_id,
        p_premium_amount: Number.parseFloat(policy.amount) || undefined,
        p_policy_start_date: policy.start_date,
        p_policy_expiry_date: policy.expiration_date,
        p_certificate_url: policy.certificate_url ?? undefined,
      });
      const links = await fetchPolicyLinks(supabase, claim.policy_id);
      return {
        policyId: claim.policy_id,
        status: 'active',
        policyNumber: links?.mycover_policy_number ?? policy.policy_number,
        inspectionLink: links?.inspection_link ?? null,
        claimLink: links?.claim_link ?? null,
        alreadyExisted: false,
      };
    }

    if (pollResult.state === 'failed') {
      await supabase.rpc('finalize_customer_insurance_activation', {
        p_policy_id: claim.policy_id,
        p_status: 'failed',
        p_mycover_request_id: initiatedRequestId,
        p_failure_reason: pollResult.reason,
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

    // Only release/mark failed if /buy/initiate hasn't handed us a request ID,
    // or if MyCover explicitly rejected with a 4xx client error.
    const isExplicitRejection =
      !initiatedRequestId ||
      (error instanceof MyCoverError &&
        error.status >= 400 &&
        error.status < 500);

    if (isExplicitRejection) {
      await supabase.rpc('finalize_customer_insurance_activation', {
        p_policy_id: claim.policy_id,
        p_status: 'failed',
        p_mycover_request_id: initiatedRequestId ?? undefined,
        p_failure_reason: message,
      });
      throw new InsuranceActivationError(
        message,
        error instanceof MyCoverError && error.status >= 400 ? 400 : 502,
        'ACTIVATION_FAILED'
      );
    }

    logger.warn({
      message: 'MyCover activation timed out after initiate; awaiting webhook',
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

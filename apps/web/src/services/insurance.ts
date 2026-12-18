import {
  isLaptopAssuranceItem,
  resolveAssuranceCoverageAmount,
  resolveAssuranceMyCoverProductId,
} from '@baci/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import {
  getMyCoverGadgetProductId,
  getMyCoverLaptopProductId,
} from '@/lib/insurance/config';
import { resolveMyCoverDeviceImage } from '@/lib/insurance/upload-device-photo';
import {
  createMyCoverClient,
  MYCOVER_PRODUCTS,
  normalizeMyCoverDeviceColor,
} from '@/lib/mycover';
import { formatPhoneForMyCover } from '@/lib/phone';
import { createClient } from '@/lib/supabase/server';
import {
  claimMerchantInsuranceSlot,
  resumeExistingMerchantPurchase,
} from './insurance-merchant-claim';
import {
  buildBaseMerchantPolicyRow,
  type DatabaseOrder,
  type DatabaseOrderItem,
  type DeviceInsuranceDetails,
  handleMerchantPurchaseError,
  type MerchantPurchaseItemResult,
  persistActiveMerchantPolicy,
} from './insurance-purchase-persistence';

export { syncClaimsStatus } from './insurance-claim-sync';
// Re-export module members so callers' import paths stay unchanged.
export type { DeviceInsuranceDetails };

/**
 * Purchase gadget insurance for a confirmed order (v2 API)
 */
export async function purchaseOrderInsurance(
  orderId: string,
  deviceDetails: DeviceInsuranceDetails,
  // Reuse the caller's already-authorized session. The confirm route may be
  // hit with a Bearer token (mobile), which has no cookies — falling back to a
  // cookie client there would read the order as anon and fail.
  client?: SupabaseClient
) {
  const supabase = client ?? createClient(await cookies());

  // 1. Fetch Order with Customer and Items
  const { data: order, error: orderError } = await supabase
    .from('orders')
    .select(`
      id, merchant_id, customer_id, customer_name, customer_email, customer_phone,
      shipping_address,
      order_items (id, product_id, name, has_assurance, assurance_plan_id, assurance_fee, price, quantity)
    `)
    .eq('id', orderId)
    .single();

  const typedOrder = order as unknown as DatabaseOrder;

  if (orderError || !typedOrder) {
    throw new Error(`Order not found: ${orderError?.message}`);
  }

  // 2. Filter for items that need assurance, then bind to a DETERMINISTIC item:
  // the merchant-selected `itemId` first, otherwise a stable order by id. The
  // embedded order_items fetch has no inherent ordering, so without this the
  // policy could be purchased for a different SKU than the device details the
  // merchant entered (and the intended item wrongly flagged as uninsured).
  const selectedItemId = deviceDetails.itemId;
  const insuredItems = typedOrder.order_items
    .filter((item: DatabaseOrderItem) => item.has_assurance)
    .sort((a, b) => {
      if (selectedItemId) {
        if (a.id === selectedItemId) return -1;
        if (b.id === selectedItemId) return 1;
      }
      return a.id.localeCompare(b.id);
    });

  if (insuredItems.length === 0) {
    return {
      success: false,
      message: 'No items in this order require assurance.',
    };
  }

  // If the merchant explicitly selected an item but it is no longer in the order
  // / no longer has assurance (stale dashboard or bad client), fail closed
  // rather than silently insuring a different SKU than the details describe.
  if (
    selectedItemId &&
    !insuredItems.some((item) => item.id === selectedItemId)
  ) {
    return {
      success: true,
      results: [
        {
          success: false,
          error:
            'Selected insurance item is no longer in the order or no longer has assurance.',
          itemId: selectedItemId,
        },
      ],
    };
  }

  // 3. Initialize MyCover Client
  const myCover = createMyCoverClient();
  if (!myCover) {
    throw new Error(
      'MyCover client could not be initialized (missing config).'
    );
  }

  // KYC is validated as required at the API boundary — never fabricate it.
  const { gender, dateOfBirth } = deviceDetails;
  if (!gender || !dateOfBirth) {
    throw new Error(
      'Insurance purchase requires policyholder gender and date_of_birth'
    );
  }

  const results: MerchantPurchaseItemResult[] = [];
  const [firstName = typedOrder.customer_name, ...remainingNames] =
    typedOrder.customer_name.trim().split(/\s+/);
  const lastName = remainingNames.join(' ') || firstName;

  // 4. Process insured items. We only collect ONE device's KYC/details at
  // confirmation, so we can faithfully insure a single device — cloning the
  // same serial/IMEI/photos across multiple policies would send the insurer
  // duplicate device data. Insure the first item and flag any extras.
  for (const [index, item] of insuredItems.entries()) {
    if (index > 0) {
      results.push({
        success: false,
        error:
          'Additional insured items require their own device details and were not insured.',
        itemId: item.id,
      });
      continue;
    }
    // Insured value comes from the trusted server-side order item price, never
    // the client-supplied deviceDetails.deviceValue, so a tampered confirm
    // payload can't inflate/deflate the coverage or premium basis.
    const insuredValue = Number(item.price);
    if (!(Number.isFinite(insuredValue) && insuredValue > 0)) {
      results.push({
        success: false,
        error: 'Insured item is missing a valid server-side price.',
        itemId: item.id,
      });
      continue;
    }
    const isLaptop =
      deviceDetails.deviceType === 'Laptop' ||
      isLaptopAssuranceItem({ name: item.name });
    const productId = resolveAssuranceMyCoverProductId({
      isLaptop,
      insuredValue,
      gadgetProductId: getMyCoverGadgetProductId(),
      laptopProductId: getMyCoverLaptopProductId(),
      assurancePlanId: item.assurance_plan_id,
    });
    const productConfig = MYCOVER_PRODUCTS[productId];
    const resolvedDeviceType = isLaptop ? 'Laptop' : deviceDetails.deviceType;
    const normalizedColor = normalizeMyCoverDeviceColor(
      deviceDetails.deviceColor
    );
    const referenceId = `baci-merch-${typedOrder.id}-${item.id}`;
    const basePolicyRow = buildBaseMerchantPolicyRow({
      orderId: typedOrder.id,
      customerId: typedOrder.customer_id,
      merchantId: typedOrder.merchant_id,
      customerName: typedOrder.customer_name,
      customerEmail: typedOrder.customer_email,
      customerPhone: typedOrder.customer_phone,
      itemId: item.id,
      itemProductId: item.product_id,
      itemName: item.name,
      productId,
      referenceId,
      coverageAmount: resolveAssuranceCoverageAmount({
        insuredValue,
        assurancePlanId: item.assurance_plan_id,
      }),
      insuredValue,
      isLaptop,
      providerName: productConfig?.providerName,
      serialNumber: deviceDetails.serialNumber,
      imei: deviceDetails.imei,
      resolvedDeviceType,
      deviceMake: deviceDetails.deviceMake,
      deviceModel: deviceDetails.deviceModel,
      normalizedColor,
    });
    const claim = await claimMerchantInsuranceSlot({
      supabase,
      basePolicyRow,
      orderId: typedOrder.id,
      itemId: item.id,
      insuredValue,
    });
    if (!claim.claimed) {
      results.push(
        'resumeRequestId' in claim
          ? await resumeExistingMerchantPurchase({
              supabase,
              myCover,
              basePolicyRow,
              existingReferenceId: claim.existingReferenceId,
              requestId: claim.resumeRequestId,
              orderId: typedOrder.id,
              itemId: item.id,
            })
          : claim.result
      );
      continue;
    }

    const effectiveRow =
      claim.referenceId === referenceId
        ? basePolicyRow
        : { ...basePolicyRow, mycover_reference_id: claim.referenceId };
    let initiationAttempted = false;
    try {
      const resolvedImageId = await resolveMyCoverDeviceImage({
        myCover,
        imageUrlOrUploadId: deviceDetails.devicePhotos.about,
      });
      initiationAttempted = true;
      const policy = await myCover.purchaseGadgetInsurance(
        {
          product_id: productId,
          first_name: firstName,
          last_name: lastName,
          email: typedOrder.customer_email,
          phone_number: formatPhoneForMyCover(typedOrder.customer_phone),
          address: typedOrder.shipping_address?.address || 'Lagos, Nigeria',
          gender,
          date_of_birth: dateOfBirth,
          device_type: resolvedDeviceType,
          device_make: deviceDetails.deviceMake,
          device_model: deviceDetails.deviceModel,
          device_color: normalizedColor,
          serial_number: deviceDetails.serialNumber,
          ...(resolvedDeviceType !== 'Laptop' && deviceDetails.imei?.trim()
            ? { imei: deviceDetails.imei.trim() }
            : {}),
          bought_for_self: true,
          reference_id: claim.referenceId,
          device_purchase_date: deviceDetails.purchaseDate,
          image_url: resolvedImageId,
          value: insuredValue,
        },
        { idempotencyKey: claim.referenceId }
      );
      const persisted = await persistActiveMerchantPolicy({
        supabase,
        basePolicyRow: effectiveRow,
        policy,
        orderId: typedOrder.id,
        itemId: item.id,
      });
      results.push(persisted);
      if (!persisted.success) continue;
    } catch (error: unknown) {
      results.push(
        await handleMerchantPurchaseError({
          supabase,
          error,
          basePolicyRow: effectiveRow,
          referenceId: claim.referenceId,
          insuredValue,
          orderId: typedOrder.id,
          itemId: item.id,
          initiationAttempted,
        })
      );
    }

    // A single assured line can carry quantity > 1 (assurance_fee is charged per
    // unit), but we only have ONE device's details, so the extra units of this
    // SKU are NOT insured — flag them so the merchant isn't told it's fully
    // active.
    const insuredUnits = Math.trunc(Number(item.quantity)) || 1;
    if (insuredUnits > 1) {
      results.push({
        success: false,
        error: `${insuredUnits - 1} additional unit(s) of this item require their own device details and were not insured.`,
        itemId: item.id,
      });
    }
  }

  return { success: true, results };
}

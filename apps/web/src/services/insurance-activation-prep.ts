import {
  GADGET_COVER_V2_MIN_VALUE_NGN,
  inferDeviceMakeFromItem,
  inferDeviceTypeFromItem,
  isLaptopAssuranceItem,
  LAPTOP_COVER_BASIC_MIN_VALUE_NGN,
  normalizeReceiptFulfillmentDetails,
  resolveAssuranceMyCoverProductId,
  resolveReceiptItemFulfillmentDetails,
} from '@baci/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getMyCoverGadgetProductId, getMyCoverLaptopProductId } from '@/env';
import { MYCOVER_PRODUCTS } from '@/lib/mycover';
import type { ActivateInsuranceInput } from '@/schemas/insurance-activation';
import {
  type ActivateInsuranceResult,
  type ClaimRpcResult,
  InsuranceActivationError,
  type OrderRow,
  type PreparedActivationContext,
} from './insurance-activation-types';

export {
  type ActivateInsuranceResult,
  type ClaimRpcResult,
  InsuranceActivationError,
  type OrderRow,
  type PreparedActivationContext,
};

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

export function splitCustomerName(fullName: string | null): {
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

export async function prepareInsuranceActivation(
  supabase: SupabaseClient,
  input: ActivateInsuranceInput,
  normalizeDeviceColor: (color?: string | null) => string
): Promise<PreparedActivationContext> {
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
    brand: product?.brand ?? null,
    category: product?.category ?? null,
    price: item.price,
  };
  const inferredType = inferDeviceTypeFromItem(itemMeta);
  if (
    (inferredType === 'Phone' || inferredType === 'Laptop') &&
    input.deviceType &&
    input.deviceType !== inferredType
  ) {
    throw new InsuranceActivationError(
      `Device type mismatch: purchased item is classified as ${inferredType}.`,
      400,
      'DEVICE_TYPE_MISMATCH'
    );
  }
  const resolvedDeviceType =
    inferredType === 'Laptop' || inferredType === 'Phone'
      ? inferredType
      : (input.deviceType ?? 'Others');
  const isLaptop =
    resolvedDeviceType === 'Laptop' || isLaptopAssuranceItem(itemMeta);
  const insuredValue = Number(item.price);
  const minValue = isLaptop
    ? LAPTOP_COVER_BASIC_MIN_VALUE_NGN
    : GADGET_COVER_V2_MIN_VALUE_NGN;
  if (!Number.isFinite(insuredValue) || insuredValue < minValue) {
    throw new InsuranceActivationError(
      `Item value must be at least NGN ${minValue.toLocaleString('en-NG')} for Ogabassey Assurance.`,
      400,
      'MIN_VALUE_NOT_MET'
    );
  }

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

  const resolvedMake =
    input.deviceMake?.trim() ||
    product?.brand?.trim() ||
    inferDeviceMakeFromItem({ brand: product?.brand, name: item.name });
  const resolvedModel = input.deviceModel?.trim() || item.name;
  const resolvedColor = normalizeDeviceColor(
    input.deviceColor?.trim() || product?.color
  );

  return {
    order,
    item,
    productId,
    providerName,
    insuredValue,
    isLaptop,
    resolvedImei,
    resolvedSerial,
    resolvedDeviceType,
    resolvedMake,
    resolvedModel,
    resolvedColor,
    fallbackImageUrl:
      item.image_url?.trim() || extractFirstProductImage(product?.images),
    itemsInsured: {
      item_id: item.id,
      product_id: item.product_id,
      product_name: item.name,
      serial_number: resolvedSerial ?? null,
      imei: !isLaptop ? (resolvedImei ?? null) : null,
      device_type: resolvedDeviceType,
      device_make: resolvedMake,
      device_model: resolvedModel,
      device_color: resolvedColor,
    },
  };
}

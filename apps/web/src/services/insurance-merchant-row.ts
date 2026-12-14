export interface DeviceInsuranceDetails {
  imei: string;
  serialNumber: string;
  deviceColor: string;
  deviceModel: string;
  deviceMake: string;
  deviceType: 'Phone' | 'Laptop' | 'Others';
  deviceValue: number;
  purchaseDate: string; // YYYY-MM-DD
  devicePhotos: {
    about: string; // URL
  };
  customerPhoto?: string;
  itemId?: string;
  gender: 'Male' | 'Female';
  dateOfBirth: string; // YYYY-MM-DD
}

export interface DatabaseOrderItem {
  id: string;
  product_id?: string | null;
  has_assurance: boolean;
  assurance_fee?: number;
  price?: number;
  quantity?: number;
  name: string;
  [key: string]: unknown;
}

export interface DatabaseOrder {
  id: string;
  merchant_id: string;
  customer_id?: string | null;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  shipping_address?: {
    address?: string;
    [key: string]: unknown;
  };
  order_items: DatabaseOrderItem[];
  [key: string]: unknown;
}

export interface BaseMerchantPolicyRow {
  order_id: string;
  order_item_id: string;
  customer_id: string | null;
  merchant_id: string;
  mycover_product_id: string;
  mycover_reference_id: string;
  coverage_amount: number;
  policy_type: 'laptop' | 'gadget';
  provider_name: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  items_insured: Record<string, unknown>;
  source: 'merchant_confirm';
}

export interface MerchantPurchaseItemResult {
  success: boolean;
  policyNumber?: string;
  status?: 'processing';
  requestId?: string | null;
  error?: string;
  itemId: string;
}

export function buildBaseMerchantPolicyRow(params: {
  orderId: string;
  customerId?: string | null;
  merchantId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  itemId: string;
  itemProductId?: string | null;
  itemName: string;
  productId: string;
  referenceId: string;
  insuredValue: number;
  isLaptop: boolean;
  providerName?: string;
  serialNumber: string;
  imei?: string;
  resolvedDeviceType: 'Phone' | 'Laptop' | 'Others';
  deviceMake: string;
  deviceModel: string;
  normalizedColor: string;
}): BaseMerchantPolicyRow {
  return {
    order_id: params.orderId,
    order_item_id: params.itemId,
    customer_id: params.customerId ?? null,
    merchant_id: params.merchantId,
    mycover_product_id: params.productId,
    mycover_reference_id: params.referenceId,
    coverage_amount: params.insuredValue,
    policy_type: params.isLaptop ? 'laptop' : 'gadget',
    provider_name: params.providerName || 'Sovereign Trust Insurance Plc',
    customer_name: params.customerName,
    customer_email: params.customerEmail,
    customer_phone: params.customerPhone,
    items_insured: {
      item_id: params.itemId,
      product_id: params.itemProductId ?? null,
      product_name: params.itemName,
      serial_number: params.serialNumber,
      imei: params.imei || null,
      device_type: params.resolvedDeviceType,
      device_make: params.deviceMake,
      device_model: params.deviceModel,
      device_color: params.normalizedColor,
    },
    source: 'merchant_confirm',
  };
}
